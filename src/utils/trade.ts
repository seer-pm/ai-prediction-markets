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

export const getQuoteTradeCalls = (
  tradeExecutor: Address,
  quotes: UniswapQuoteTradeResult[],
  saleName?: SaleName,
) => {
  const calls = quotes
    .map((quote) => {
      return [
        ...getTradeApprovals7702(tradeExecutor, quote),
        { ...getUniswapTradeExecution(quote, tradeExecutor), sale: saleName?.(quote) },
        // A swap that stops at its limit, or where the pool's money ends, leaves part of the approval unused
        ...(quote.sqrtPriceLimitX96 !== undefined ? getTradeApprovals7702(tradeExecutor, quote, 0n) : []),
      ];
    })
    .flat();
  return calls;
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
