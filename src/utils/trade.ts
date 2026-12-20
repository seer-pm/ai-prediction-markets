import type { Execution } from "@/hooks/useCheck7702Support";
import { getUniswapTradeExecution } from "@/lib/trade/executeUniswapTrade";
import { getTradeApprovals7702 } from "@/lib/trade/getApprovals7702";
import { BatchTxResult, UniswapQuoteTradeResult } from "@/types";
import { Address } from "viem";

type SaleName = (quote: UniswapQuoteTradeResult) => string | undefined;

/** Names a sale after the position it sells, so a run can say which one it left out. */
export const saleNames = <Row extends { wrappedTokens: Address[] }>(
  rows: Row[],
  sides: readonly [string, string],
  nameOf: (row: Row) => string,
): SaleName => {
  const names = new Map(
    rows.flatMap((row) =>
      sides.map((side, i) => [row.wrappedTokens[i]?.toLowerCase(), `${nameOf(row)} (${side})`] as const),
    ),
  );
  return ({ swapType, sellToken }) => (swapType === "sell" ? names.get(sellToken.toLowerCase()) : undefined);
};
/** A market's two sides, in the order of its outcome tokens. */
export const ZCASH_SIDES = ["YES", "NO"] as const;
export const ORIGINALITY_SIDES = ["DOWN", "UP"] as const;
/** Under "Strategy executed", when a sale was left out: the dialog names it */
export const NOT_SOLD_SEE_DIALOG = "Not everything was sold. See the dialog.";
/** Under "Strategy executed", when the run only sold what was already held. `left` names what it could not trade. */
export const salesOnlySeeDialog = (left = "") =>
  `Only your own positions were sold.${left && ` ${left}`} See the dialog.`;

/** What the chain said of a run, or a step of it, that went through */
export type RunReceipt = Extract<BatchTxResult, { status: true }>;

/** The calls of each trade, which belong together: the approval, the swap, and the end of the approval. */
export const getQuoteTrades = (
  tradeExecutor: Address,
  quotes: UniswapQuoteTradeResult[],
  saleName?: SaleName,
): Execution[][] =>
  quotes.map((quote) => {
    return [
      ...getTradeApprovals7702(tradeExecutor, quote),
      { ...getUniswapTradeExecution(quote, tradeExecutor), sale: saleName?.(quote) },
      // A swap that stops at its limit, or where the pool's money ends, leaves part of the approval unused
      ...(quote.sqrtPriceLimitX96 ? getTradeApprovals7702(tradeExecutor, quote, 0n) : []),
    ];
  });

export const getQuoteTradeCalls = (...args: Parameters<typeof getQuoteTrades>) => getQuoteTrades(...args).flat();

/** The most calls in one transaction of a run */
const BATCH_SIZE = 100;

/** Transactions of whole groups of calls: a trade, or a market's mint with its trades, is never cut in two. */
export const inBatches = (groups: Execution[][]): Execution[][] => {
  const batches: Execution[][] = [];
  for (const group of groups) {
    const last = batches[batches.length - 1];
    if (last && last.length + group.length <= BATCH_SIZE) last.push(...group);
    else if (group.length) batches.push([...group]);
  }
  return batches;
};

/**
 * Explains why a sell phase produced no collateral. The old code only measured the collateral
 * delta, so a batch that never reached the chain was reported as "cannot sell overvalued tokens",
 * which blamed the market for what was usually a dropped transaction.
 */
export const describeSellFailure = (
  result: BatchTxResult & { status: true },
  collateralSymbol: string,
) => {
  if (result.executedCalls === 0 && result.prunedCalls === 0) {
    return "Sell phase never ran: no sell orders were submitted.";
  }
  if (result.executedCalls === 0) {
    return `Sell phase did not execute: all ${result.prunedCalls} sell calls reverted in simulation (stale quotes or insufficient token balance).`;
  }
  return `Sell orders executed but produced no ${collateralSymbol}${
    result.prunedCalls > 0 ? ` (${result.prunedCalls} of the calls were dropped)` : ""
  }.`;
};
