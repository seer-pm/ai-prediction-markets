import { formatUnits, type Address } from "viem";
import type { Token } from "@/types";
import { collateral } from "./constants";

/**
 * The USDC <-> sUSDS swap on Optimism goes through one Uniswap v3 pool (0.05% fee). It replaces
 * Spark's PSM3, drained on 2026-11-23. The pool is small and its money comes from one wallet, so
 * every order is held against the full sUSDS rate: an order larger than one side of the pool still
 * gets a quote, for the part that fits.
 *
 * Nothing here reads the chain (see hooks/useSusdsPool).
 */

export const USDC: Token = {
  address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
  symbol: "USDC",
  decimals: 6,
};

/** 0.05%. Its address, from the factory: 0xF8D503a342336cca3b1eC826433935f1bFddB5fD. */
export const SUSDS_POOL_FEE = 500;

/** Refuse an order that gets over 1% less than the full sUSDS rate. */
export const MAX_GAP = 0.01;

/** A swap pays at least the quote less 0.2%, or it reverts. */
const MIN_RECEIVED_BPS = 9980n;

/** 0.01 of either token. Below it, rounding to USDC's 6 decimals starts to look like a bad price. */
export const SMALLEST_SWAP = "0.01";

/** Under this many dollars, a side of the pool counts as empty: rounding and fees leave dust behind. */
const DUST_USD = 1;

/** "buy" pays USDC for sUSDS, "sell" pays sUSDS for USDC. */
export type SwapDirection = "buy" | "sell";

export const tokensFor = (direction: SwapDirection) =>
  direction === "buy"
    ? { tokenIn: USDC, tokenOut: collateral }
    : { tokenIn: collateral, tokenOut: USDC };

const RATE_ONE = 10n ** 18n;
const USDC_TO_18 = 10n ** 12n;

/** What `amountIn` is worth in the other token at the full rate: dollars per sUSDS, 18 decimals. */
export const atFullRate = (direction: SwapDirection, amountIn: bigint, rate: bigint) =>
  direction === "buy"
    ? (amountIn * USDC_TO_18 * RATE_ONE) / rate
    : (amountIn * rate) / RATE_ONE / USDC_TO_18;

/** How far `out` is below the full-rate amount: 0.01 is 1%. Negative when the pool pays more. */
export const gapToFullRate = (out: bigint, full: bigint) =>
  full <= 0n ? 1 : Number(((full - out) * 1_000_000n) / full) / 1_000_000;

// Uniswap's price limits (TickMath), one step in: where a swap stops when the pool runs out
const LOWEST_PRICE = 4295128739n + 1n;
const HIGHEST_PRICE = 1461446703485210103287273052203988822378723970342n - 1n;

/**
 * Whether the pool runs out partway. Such an order can still be within the gap (1,005 asked of a pool
 * with 1,000), but only part of it would be taken.
 */
export const runsOut = (sqrtPriceAfter: bigint) =>
  sqrtPriceAfter <= LOWEST_PRICE || sqrtPriceAfter >= HIGHEST_PRICE;

export interface PoolAnswer {
  out: bigint;
  /** Below the full sUSDS rate, with the pool's fee in it: 0.01 is 1% */
  gap: number;
  isPartial: boolean;
}

export const fitsPool = ({ gap, isPartial }: PoolAnswer) => !isPartial && gap <= MAX_GAP;

export const minReceived = (out: bigint) => (out * MIN_RECEIVED_BPS) / 10_000n;

export interface PoolState {
  pool: Address | null;
  usdc: bigint;
  susds: bigint;
  /** Dollars per sUSDS, 18 decimals; 0 with no pool */
  rate: bigint;
}

/**
 * - "unavailable": no pool yet, or no money in it;
 * - "soldOut": this side has run out, the other still has money;
 * - "open": ask for a quote.
 */
export type PoolStatus = "unavailable" | "soldOut" | "open";

export const poolStatus = (state: PoolState, direction: SwapDirection): PoolStatus => {
  if (!state.pool) return "unavailable";
  const usdc = Number(formatUnits(state.usdc, USDC.decimals));
  const susds = Number(formatUnits((state.susds * state.rate) / RATE_ONE, collateral.decimals));
  if (usdc < DUST_USD && susds < DUST_USD) return "unavailable";
  return (direction === "buy" ? susds : usdc) < DUST_USD ? "soldOut" : "open";
};

/** An order this large takes all the pool holds and still falls over 1% short, so it never fits. */
export const neverFits = (state: PoolState, direction: SwapDirection) => {
  const full =
    direction === "buy"
      ? atFullRate("sell", state.susds, state.rate)
      : atFullRate("buy", state.usdc, state.rate);
  return (full * 102n) / 100n + 1n;
};

const QUOTES_PER_ROUND = 8n;
const MAX_ROUNDS = 8;

/**
 * The largest order that stays within the gap, to about 0.2%. The price only gets worse with size, so
 * each round asks for eight sizes at once and goes on between the last that fits and the first that
 * does not. A quote that fails rejects: a guess is not shown as a limit.
 */
export async function findLargest(tooMuch: bigint, fits: (amount: bigint) => Promise<boolean>) {
  let low = 0n;
  let high = tooMuch;
  for (let round = 0; round < MAX_ROUNDS && high - low > low / 500n; round++) {
    const step = (high - low) / (QUOTES_PER_ROUND + 1n);
    if (step === 0n) break;
    const sizes = Array.from({ length: Number(QUOTES_PER_ROUND) }, (_, i) => low + step * BigInt(i + 1));
    const answers = await Promise.all(sizes.map(fits));
    const firstMiss = answers.indexOf(false);
    if (firstMiss === -1) low = sizes[sizes.length - 1];
    else {
      high = sizes[firstMiss];
      if (firstMiss > 0) low = sizes[firstMiss - 1];
    }
  }
  return low;
}

/** Cut, never rounded up, so an amount shown as "at least" or "at most" holds as printed. */
export const cutTo = (value: bigint, decimals: number, places: number) => {
  const unit = 10n ** BigInt(Math.max(decimals - places, 0));
  return (value / unit) * unit;
};

/** A limit a person can read and type: whole tokens from 100 up, cents under it. */
export const readableLimit = (value: bigint, decimals: number) =>
  cutTo(value, decimals, value >= 100n * 10n ** BigInt(decimals) ? 0 : 2);

/** Two decimals from 1 up, four under it, cut. */
export const formatCut = (value: bigint, decimals: number) => {
  const places = value >= 10n ** BigInt(decimals) ? 2 : 4;
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: places }).format(
    Number(formatUnits(cutTo(value, decimals, places), decimals)),
  );
};

/** "0.08%", and "Less than 0.01%" where two decimals would print a zero or the pool pays over the rate. */
export const formatGap = (gap: number) => (gap < 0.0001 ? "Less than 0.01%" : `${(gap * 100).toFixed(2)}%`);
