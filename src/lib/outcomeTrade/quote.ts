import { QuoterV2Abi } from "@/abis/QuoterV2Abi";
import { config } from "@/config/wagmi";
import { readContract } from "@wagmi/core";
import { BaseError, ContractFunctionRevertedError, parseAbi, type Address } from "viem";
import type { TradeChain } from "./chains";
import { readPools } from "./market";
import {
  HIGH_IMPACT,
  isToken0,
  isWithinLimit,
  mainPool,
  minimumOut,
  priceImpact,
  priceLimit,
  sharePrice,
  type Pool,
  type Side,
} from "./pools";

// Read as views: simulateContract goes through the wallet and fails while it is on another network
const quoterV3 = [{ ...QuoterV2Abi[0], stateMutability: "view" }] as const;
const quoterV3Back = parseAbi([
  "struct BackParams { address tokenIn; address tokenOut; uint256 amount; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactOutputSingle(BackParams) view returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 ticksCrossed, uint256 gasEstimate)",
]);
const quoterV4 = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteParams) view returns (uint256 amountOut, uint256 gasEstimate)",
]);

export interface Order {
  chain: TradeChain;
  side: Side;
  /** The outcome token and what it is paid with */
  token: Address;
  collateral: Address;
  amountIn: bigint;
}

export interface Quote extends Order {
  pool: Pool;
  out: bigint;
  minOut: bigint;
  /** Collateral per share before this trade, in the main pool (see `mainPool`), whichever pool takes it */
  price: number;
  /** Collateral per share, on average over this trade */
  average: number;
  /** Against that price, fee included: 0.01 is 1% */
  impact: number;
  /** The main pool cannot take it all, so it goes to the other one, as long as `impact` is below `HIGH_IMPACT` */
  isPastMain: boolean;
}

/** There is no money for this, or not enough for all of it at a fair price */
export interface Refusal {
  refused: "empty" | "tooLarge";
  /** The most that works at this moment, where that can be told */
  largest?: bigint;
  /** `largest` is past what the main pool takes: above it the price gets `HIGH_IMPACT` worse, or the other pool runs out */
  isPastMain?: boolean;
}
export type QuoteAnswer = Quote | Refusal;

export const isQuote = (answer: QuoteAnswer | undefined): answer is Quote => !!answer && "out" in answer;

export const tokensOf = ({ side, token, collateral }: Pick<Order, "side" | "token" | "collateral">) =>
  side === "buy" ? { tokenIn: collateral, tokenOut: token } : { tokenIn: token, tokenOut: collateral };

/** What one pool pays for the whole amount, or null if it cannot take all of it. Throws when it cannot be asked. */
async function askPool(order: Order, pool: Pool): Promise<bigint | null> {
  const { chain, side, amountIn } = order;
  const { tokenIn, tokenOut } = tokensOf(order);
  const outcomeIsToken0 = isToken0(order.token, order.collateral);
  if (!isWithinLimit(side, outcomeIsToken0, pool.sqrtPriceX96)) return null;
  try {
    if (pool.kind === "v4") {
      // An amount that empties the pool has the hook walk thousands of price steps. With gas of its own it is
      // asked alone: folded into a multicall with the v3 pools, it could use up theirs. Every limit order in
      // the way costs gas too (about 130,000), so what does not fit in one transaction must be refused
      // here: a tenth is kept for what the trade adds around the swap.
      const own = { gas: (chain.maxTxGas * 9n) / 10n };
      const [out] = await readContract(config, {
        ...own,
        address: chain.v4.quoter,
        chainId: chain.id as never,
        abi: quoterV4,
        functionName: "quoteExactInputSingle",
        args: [{ poolKey: pool.key, zeroForOne: isToken0(tokenIn, tokenOut), exactAmount: amountIn, hookData: "0x" }],
      });
      return out;
    }
    const limit = priceLimit(side, outcomeIsToken0);
    const [out, sqrtPriceAfter] = await readContract(config, {
      address: chain.v3.quoter,
      chainId: chain.id as never,
      abi: quoterV3,
      functionName: "quoteExactInputSingle",
      args: [{ tokenIn, tokenOut, amountIn, fee: pool.fee, sqrtPriceLimitX96: limit }],
    });
    return sqrtPriceAfter === limit ? null : out;
  } catch (error) {
    // The v4 quoter refuses an amount the pool cannot take in full. Anything else is a failed read, and
    // must not pass for a pool without liquidity.
    if (error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError)) return null;
    throw error;
  }
}

/** More than any pool holds */
const EVERYTHING = 2n ** 120n;

/** The most a v3 pool takes: what it pays out when asked for everything, then what that costs. */
async function largestOrder(order: Order, pool: Pool & { kind: "v3" }): Promise<bigint> {
  const { chain, side } = order;
  const outcomeIsToken0 = isToken0(order.token, order.collateral);
  if (!isWithinLimit(side, outcomeIsToken0, pool.sqrtPriceX96)) return 0n;
  const params = { ...tokensOf(order), fee: pool.fee, sqrtPriceLimitX96: priceLimit(side, outcomeIsToken0) };
  const [out] = await readContract(config, {
    address: chain.v3.quoter,
    chainId: chain.id as never,
    abi: quoterV3,
    functionName: "quoteExactInputSingle",
    args: [{ ...params, amountIn: EVERYTHING }],
  });
  if (!out) return 0n;
  const [amountIn] = await readContract(config, {
    address: chain.v3.quoter,
    chainId: chain.id as never,
    abi: quoterV3Back,
    functionName: "quoteExactOutputSingle",
    args: [{ ...params, amount: out }],
  });
  return amountIn;
}

/** How many times the span between an amount that works and one that does not is halved: to about 0.4% of it */
const HALVINGS = 8;

/** The most that gets a fair answer, between `fits` and an amount that does not */
async function largestFair(isFair: (amountIn: bigint) => Promise<boolean>, fits: bigint, tooMuch: bigint): Promise<bigint> {
  for (let i = 0; i < HALVINGS; i++) {
    const middle = (fits + tooMuch) / 2n;
    if (await isFair(middle)) fits = middle;
    else tooMuch = middle;
  }
  return fits;
}

/**
 * What an order would do, read now. Seer's v4 pool, which anyone can open at any price, is gone to when
 * it pays more than the main pool. An amount the main pool cannot take goes there only when its average
 * price is close to the main pool's price: less than `HIGH_IMPACT` worse.
 */
export async function quoteOrder(order: Order): Promise<QuoteAnswer> {
  const pools = await readPools(order.chain, order.token, order.collateral);
  const main = mainPool(pools);
  if (!main) return { refused: "empty" };
  const answers = await Promise.all(pools.map(async (pool) => ({ pool, out: await askPool(order, pool) })));
  const tooLarge: Refusal = { refused: "tooLarge" };
  const price = sharePrice(main.sqrtPriceX96, isToken0(order.token, order.collateral));
  const isPastMain = !answers.find(({ pool }) => pool === main)!.out;
  if (isPastMain) {
    if (main.kind === "v4") return main.liquidity > 0n ? tooLarge : { refused: "empty" };
    const largest = await largestOrder(order, main);
    // A pool with nothing left on this side can be moved to any price for free: it says nothing of a fair one
    if (largest <= 0n) return { refused: "empty" };
    const other = answers.find(({ pool }) => pool !== main);
    if (!other) return { ...tooLarge, largest };
    const isFair = (amountIn: bigint, out: bigint | null) => !!out && priceImpact(order.side, price, amountIn, out) < HIGH_IMPACT;
    if (!isFair(order.amountIn, other.out)) {
      const isFairThere = async (amountIn: bigint) => isFair(amountIn, await askPool({ ...order, amountIn }, other.pool));
      if (!(await isFairThere(largest))) return { ...tooLarge, largest };
      return { ...tooLarge, largest: await largestFair(isFairThere, largest, order.amountIn), isPastMain };
    }
  }
  const { pool, out } = answers.reduce((best, next) => ((next.out ?? 0n) > best.out! ? next : best)) as { pool: Pool; out: bigint };
  const average = order.side === "buy" ? Number(order.amountIn) / Number(out) : Number(out) / Number(order.amountIn);
  // A share never pays out more than one collateral
  if (order.side === "buy" && average > 1) return tooLarge;
  const impact = priceImpact(order.side, price, order.amountIn, out);
  return { ...order, pool, out, minOut: minimumOut(out), price, average, impact, isPastMain };
}
