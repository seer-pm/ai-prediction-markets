import { QuoterV2Abi } from "@/abis/QuoterV2Abi";
import { config } from "@/config/wagmi";
import { readContract } from "@wagmi/core";
import { BaseError, ContractFunctionRevertedError, parseAbi, type Address } from "viem";
import type { TradeChain } from "./chains";
import { readPools } from "./market";
import {
  isToken0,
  isWithinLimit,
  minimumOut,
  priceImpact,
  priceLimit,
  sharePrice,
  type Pool,
  type Side,
} from "./pools";

// Read as views: simulateContract goes through the wallet and fails while it is on another network
const quoterV3 = [{ ...QuoterV2Abi[0], stateMutability: "view" }] as const;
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
  /** Collateral per share in that pool before this trade */
  price: number;
  /** Collateral per share, on average over this trade */
  average: number;
  /** Against the pool's price before the trade, fee included: 0.01 is 1% */
  impact: number;
}

/** No pool with money in it, or none that takes all of this amount */
export interface Refusal {
  refused: "empty" | "tooLarge";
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

/** The best price any pool gives for the whole amount, read now */
export async function quoteOrder(order: Order): Promise<QuoteAnswer> {
  const pools = await readPools(order.chain, order.token, order.collateral);
  const answers = await Promise.all(pools.map(async (pool) => ({ pool, out: await askPool(order, pool) })));
  let best: { pool: Pool; out: bigint } | undefined;
  for (const { pool, out } of answers) if (out && (!best || out > best.out)) best = { pool, out };
  const tooLarge: Refusal = { refused: "tooLarge" };
  if (!best) return pools.some((pool) => pool.liquidity > 0n) ? tooLarge : { refused: "empty" };
  const { pool, out } = best;
  const average = order.side === "buy" ? Number(order.amountIn) / Number(out) : Number(out) / Number(order.amountIn);
  // A share never pays out more than one collateral
  if (order.side === "buy" && average > 1) return tooLarge;
  const price = sharePrice(pool.sqrtPriceX96, isToken0(order.token, order.collateral));
  const impact = priceImpact(order.side, price, order.amountIn, out);
  return { ...order, pool, out, minOut: minimumOut(out), price, average, impact };
}
