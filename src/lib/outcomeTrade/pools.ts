import {
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseAbi,
  parseAbiParameters,
  type Address,
  type Hex,
} from "viem";
import { getUniswapSwapExecution } from "@/lib/trade/executeUniswapTrade";
import { isContestPool } from "@/utils/contestPools";
import type { TradeChain } from "./chains";

/**
 * One outcome token against its collateral, in either kind of pool: Uniswap v3 (every contest so
 * far) or Seer's v4 limit-order pool. Nothing here reads the chain (see ./market and ./quote).
 */

export type Side = "buy" | "sell";

export interface PoolKey {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
}

export type Pool = { sqrtPriceX96: bigint; liquidity: bigint } & (
  | { kind: "v3"; fee: number }
  | { kind: "v4"; key: PoolKey }
);

/**
 * The pool an order is measured by: the contest's own, or Seer's v4 one where the contest has none.
 * Its price is the price shown, and the impact is against it. The other one is gone to when it pays
 * more, or for an amount this one cannot take, as long as the impact stays below `HIGH_IMPACT`.
 */
export const mainPool = (pools: Pool[]) =>
  pools.find((pool) => pool.kind === "v3" && isContestPool({ feeTier: pool.fee })) ?? pools.find((pool) => pool.kind === "v4");

const Q96 = 2n ** 96n;

export const isToken0 = (token: Address, other: Address) => token.toLowerCase() < other.toLowerCase();

export const v4PoolKey = (chain: TradeChain, a: Address, b: Address): PoolKey => {
  const [currency0, currency1] = isToken0(a, b) ? [a, b] : [b, a];
  return { currency0, currency1, ...chain.v4.pool };
};

export const v4PoolId = (key: PoolKey): Hex =>
  keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );

/** Collateral per share, from a pool's price. Both tokens have 18 decimals, as all of Seer's have. */
export const sharePrice = (sqrtPriceX96: bigint, outcomeIsToken0: boolean) => {
  const root = Number(sqrtPriceX96) / Number(Q96);
  const price = root * root;
  return outcomeIsToken0 ? price : 1 / price;
};

/**
 * Where a v3 quote stops looking: 1 collateral per share when buying (no share pays out more), a
 * millionth when selling. A quote that ends there was only partly filled. Without a limit a pool that
 * runs out is walked to the far end of its price range, thousands of reads long.
 */
export const priceLimit = (side: Side, outcomeIsToken0: boolean) =>
  side === "buy" ? Q96 : outcomeIsToken0 ? Q96 / 1000n : Q96 * 1000n;

/** Whether the pool's price is still on the near side of that limit */
export const isWithinLimit = (side: Side, outcomeIsToken0: boolean, sqrtPriceX96: bigint) =>
  (side === "buy") === outcomeIsToken0
    ? sqrtPriceX96 < priceLimit(side, outcomeIsToken0)
    : sqrtPriceX96 > priceLimit(side, outcomeIsToken0);

/** Seer's own default for a market order */
export const MAX_SLIPPAGE_BPS = 100n;
export const minimumOut = (out: bigint) => (out * (10_000n - MAX_SLIPPAGE_BPS)) / 10_000n;

/** From here on the cost of a thin pool is said in words too */
export const HIGH_IMPACT = 0.05;

/** How much worse than `price`, the main pool's before the trade, fee included: 0.01 is 1% */
export const priceImpact = (side: Side, price: number, amountIn: bigint, out: bigint) => {
  const fair = side === "buy" ? Number(amountIn) / price : Number(amountIn) * price;
  return fair > 0 ? Math.max(0, 1 - Number(out) / fair) : 1;
};

const erc20 = parseAbi(["function approve(address, uint256) returns (bool)", "function transfer(address, uint256) returns (bool)"]);
const universalRouter = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);

const DEADLINE_S = 20 * 60;

const V4_SWAP = "0x10";
/** SWAP_EXACT_IN_SINGLE, SETTLE, TAKE */
const SWAP_AND_PAY = "0x060b0e";
const swapParams = parseAbiParameters([
  "Swap swap",
  "struct Swap { PoolKey poolKey; bool zeroForOne; uint128 amountIn; uint128 amountOutMinimum; bytes hookData; }",
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
]);

/**
 * The router swaps tokens it was handed, so the wallet never approves it. It settles exactly `amountIn`:
 * a pool that takes less leaves a balance open, and Uniswap refuses the whole transaction.
 */
const v4Swap = (key: PoolKey, tokenIn: Address, tokenOut: Address, amountIn: bigint, minOut: bigint, holder: Address, deadline: bigint) => {
  const steps = [
    encodeAbiParameters(swapParams, [
      { poolKey: key, zeroForOne: isToken0(tokenIn, tokenOut), amountIn, amountOutMinimum: minOut, hookData: "0x" },
    ]),
    // false: from the router's own tokens
    encodeAbiParameters(parseAbiParameters("address, uint256, bool"), [tokenIn, amountIn, false]),
    // 0: all that the swap gave
    encodeAbiParameters(parseAbiParameters("address, address, uint256"), [tokenOut, holder, 0n]),
  ];
  return encodeFunctionData({
    abi: universalRouter,
    functionName: "execute",
    args: [V4_SWAP, [encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), [SWAP_AND_PAY, steps])], deadline],
  });
};

/** The trade wallet's two calls, in one transaction: give the router exactly this much to take (v3) or outright (v4), then swap it. */
export function swapCalls({
  chain,
  pool,
  tokenIn,
  tokenOut,
  amountIn,
  minOut,
  holder,
  now = Date.now(),
}: {
  chain: TradeChain;
  pool: Pool;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  minOut: bigint;
  holder: Address;
  now?: number;
}): { to: Address; data: Hex }[] {
  if (pool.kind === "v4") {
    const { router } = chain.v4;
    const deadline = BigInt(Math.floor(now / 1000) + DEADLINE_S);
    return [
      { to: tokenIn, data: encodeFunctionData({ abi: erc20, functionName: "transfer", args: [router, amountIn] }) },
      { to: router, data: v4Swap(pool.key, tokenIn, tokenOut, amountIn, minOut, holder, deadline) },
    ];
  }
  const { router } = chain.v3;
  const swap = getUniswapSwapExecution({
    tokenIn,
    tokenOut,
    fee: pool.fee,
    recipient: holder,
    amountIn,
    amountOutMinimum: minOut,
  });
  return [
    { to: tokenIn, data: encodeFunctionData({ abi: erc20, functionName: "approve", args: [router, amountIn] }) },
    { to: router, data: swap.data as Hex },
  ];
}
