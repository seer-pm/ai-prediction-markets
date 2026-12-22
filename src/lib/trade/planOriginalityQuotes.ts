import type { OriginalityQuoteResult, OriginalityTableData, UniswapQuoteTradeResult } from "@/types";
import { DECIMALS, VOLUME_MIN } from "@/utils/constants";
import { formatUnits, parseUnits, type Address } from "viem";
import { exactAmount } from "./exactAmount";
import { OutOfBoundsError } from "./ownNumber";
import type { ZcashLegQuoter } from "./planZcashQuotes";
import { settleWithRetry, type QuoteFailure } from "./settleWithRetry";

/**
 * Trade planning for markets that end between Down and Up, one per repository. No browser and no
 * chain in here: the website (`getQuote.ts`) and the command-line script (`agent/`) each hand in
 * what prices a swap, so both plan the same trades. `wrappedTokens` is [DOWN, UP, Invalid].
 */

export type OutcomeQuoter = ZcashLegQuoter;
type TradeSide = "UP" | "DOWN";
type TradeAction = "buy" | "sell";

const getBoundedOriginalityQuote = async ({
  quote,
  row,
  amount,
  side,
  action,
}: {
  quote: OutcomeQuoter;
  row: OriginalityTableData;
  amount: string;
  side: TradeSide;
  action: TradeAction;
}) => {
  const tokenIndex = side === "UP" ? 1 : 0;
  const token = row.wrappedTokens[tokenIndex];

  const volumeUntilPrice = side === "UP" ? row.volumeUntilUpPrice : row.volumeUntilDownPrice;

  if (!volumeUntilPrice) return null;

  const availableVolume = parseUnits(amount, DECIMALS);

  const cappedVolume =
    parseUnits(volumeUntilPrice.toString(), DECIMALS) > availableVolume
      ? formatUnits(availableVolume, DECIMALS)
      : volumeUntilPrice.toString();

  if (Number(cappedVolume) < VOLUME_MIN) return null;

  const number = row.predictedOriginality;
  if (number === null) return null;

  return quote(
    cappedVolume,
    {
      address: token,
      symbol: side,
      decimals: DECIMALS,
    },
    {
      address: row.collateralToken,
      symbol: row.repo,
      decimals: DECIMALS,
    },
    action,
    side === "UP" ? number : 1 - number,
  );
};

const simpleBuyOriginalityQuotes = async ({
  quote,
  amount,
  row,
}: {
  quote: OutcomeQuoter;
  amount: string;
  row: OriginalityTableData;
}) => {
  if (!row.upDifference || !row.downDifference) return [];

  const side = row.upDifference > 0 ? "UP" : "DOWN";

  const buyQuote = await getBoundedOriginalityQuote({
    quote,
    row,
    amount,
    side,
    action: "buy",
  });

  return buyQuote ? [buyQuote] : [];
};

const complexBuyOriginalityQuotes = async ({
  quote,
  amount,
  row,
}: {
  quote: OutcomeQuoter;
  amount: string;
  row: OriginalityTableData;
}) => {
  if (!row.upDifference || !row.downDifference) return [];

  const sellSide = row.upDifference < 0 ? "UP" : "DOWN";

  // 1. sell overvalued side
  const sellQuote = await getBoundedOriginalityQuote({
    quote,
    row,
    amount,
    side: sellSide,
    action: "sell",
  });

  if (!sellQuote) return [];

  // 2. use proceeds to buy undervalued
  const buyAmount = formatUnits(sellQuote.value, DECIMALS);

  const buySide = sellSide === "UP" ? "DOWN" : "UP";

  const buyQuote = await getBoundedOriginalityQuote({
    quote,
    row,
    amount: buyAmount,
    side: buySide,
    action: "buy",
  });

  return buyQuote ? [sellQuote, buyQuote] : [sellQuote];
};

const dualBuyOriginalityQuotes = async ({
  quote,
  amount,
  row,
}: {
  quote: OutcomeQuoter;
  amount: string;
  row: OriginalityTableData;
}) => {
  const half = formatUnits(parseUnits(amount, DECIMALS) / 2n, DECIMALS);

  const [up, down] = await Promise.all([
    getBoundedOriginalityQuote({ quote, row, amount: half, side: "UP", action: "buy" }),
    getBoundedOriginalityQuote({ quote, row, amount: half, side: "DOWN", action: "buy" }),
  ]);

  return [up, down].filter(Boolean) as UniswapQuoteTradeResult[];
};

const dualSellOriginalityQuotes = async ({
  quote,
  amount,
  row,
}: {
  quote: OutcomeQuoter;
  amount: string;
  row: OriginalityTableData;
}) => {
  const [up, down] = await Promise.all([
    getBoundedOriginalityQuote({ quote, row, amount, side: "UP", action: "sell" }),
    getBoundedOriginalityQuote({ quote, row, amount, side: "DOWN", action: "sell" }),
  ]);

  return [up, down].filter(Boolean) as UniswapQuoteTradeResult[];
};

// UP+DOWN>1 arbitrage: mint complete sets and sell both sides until each pool reaches its
// proportional share of 1. Only sets minted here are sold, never what is already held: a holding is
// sold down to the person's number and no further (`getSellFromBalanceQuotes`). Null when the sets
// would not bring back what they cost. A sell that fails to quote fails the row (retried, then
// named) rather than selling one side alone.
const arbSellOriginalityQuotes = async ({
  quote,
  row,
}: {
  quote: OutcomeQuoter;
  row: OriginalityTableData;
}): Promise<OriginalityQuoteResult | null> => {
  const size = Math.min(row.volumeUntilUpEqual, row.volumeUntilDownEqual, Number(row.amount ?? "0"));
  if (size < VOLUME_MIN) return null;
  const mint = exactAmount(size, parseUnits(row.amount ?? "0", DECIMALS));

  const sellSide = (symbol: TradeSide) =>
    quote(
            mint,
      { address: row.wrappedTokens[symbol === "UP" ? 1 : 0], symbol, decimals: DECIMALS },
      { address: row.collateralToken, symbol: row.repo, decimals: DECIMALS },
      "sell",
    );
  const quotes = await Promise.all([sellSide("UP"), sellSide("DOWN")]);
  if (quotes[0].value + quotes[1].value < parseUnits(mint, DECIMALS)) return null;

  return { quoteType: "arb-sell", quotes, row, mintAmount: mint };
};

const compareOriginalityQuotes = async ({
  quote,
  row,
}: {
  quote: OutcomeQuoter;
  row: OriginalityTableData;
}): Promise<OriginalityQuoteResult | undefined> => {
  // A market without a number in the person's file is never touched.
  if (!row.amount || !row.hasPrediction) return;
  if (row.heldBack) throw new OutOfBoundsError();
  const amount = row.amount;
  // UP+DOWN>1 arbitrage takes priority, and does not depend on the number.
  const arbQuote = await arbSellOriginalityQuotes({ quote, row });
  if (arbQuote) return arbQuote;
  if (!row.upDifference || !row.downDifference) return;
  // check if both are overvalued or undervalued
  const isUpUndervalued = row.upDifference > 0;
  const isDownUndervalued = row.downDifference > 0;
  const isUpOvervalued = row.upDifference < 0;
  const isDownOvervalued = row.downDifference < 0;
  if (isUpUndervalued && isDownUndervalued) {
    const quotes = await dualBuyOriginalityQuotes({ quote, amount, row });
    return {
      quoteType: "dual-buy",
      quotes,
      row,
    };
  }
  if (isUpOvervalued && isDownOvervalued) {
    const quotes = await dualSellOriginalityQuotes({ quote, amount, row });
    return {
      quoteType: "dual-sell",
      quotes,
      row,
    };
  }
  const [complexQuoteResults, simpleQuoteResults] = await Promise.all([
    complexBuyOriginalityQuotes({ quote, amount, row }),
    simpleBuyOriginalityQuotes({ quote, amount, row }),
  ]);
  const complexBuyQuote = complexQuoteResults[1];
  const simpleBuyQuote = simpleQuoteResults[0];
  if (!simpleBuyQuote && !complexBuyQuote) return;
  // Making sets also leaves one token of the cheap side for each. Only as many as the pools can use
  // count: with far more money than that, the sets alone looked better than any purchase, and the run
  // found nothing to trade.
  const usable = exactAmount(Math.max(row.volumeUntilUpPrice, row.volumeUntilDownPrice), parseUnits(amount, DECIMALS));
  const isUseSimple =
    simpleBuyQuote &&
    simpleBuyQuote.value > (complexBuyQuote?.value ?? 0n) + parseUnits(usable, DECIMALS);
  return isUseSimple
    ? {
        quoteType: "simple",
        quotes: simpleQuoteResults,
        row,
      }
    : {
        quoteType: "complex",
        quotes: complexQuoteResults,
        row,
      };
};

const getSellFromBalanceForSide = async ({
  quote,
  row,
  side,
}: {
  quote: OutcomeQuoter;
  row: OriginalityTableData;
  side: "UP" | "DOWN";
}) => {
  const isOvervalued =
    side === "UP"
      ? row.upDifference && row.upDifference < 0
      : row.downDifference && row.downDifference < 0;

  if (!isOvervalued) return null;

  const balance = side === "UP" ? (row.upBalance ?? 0n) : (row.downBalance ?? 0n);

  if (!balance || balance === 0n) return null;

  const amount = formatUnits(balance, DECIMALS);

  return getBoundedOriginalityQuote({
    quote,
    row,
    amount,
    side,
    action: "sell",
  });
};

export const getSellFromBalanceQuotes = async ({
  quote,
  tableData,
}: {
  quote: OutcomeQuoter;
  tableData: OriginalityTableData[];
}) => {
  const legs: { row: OriginalityTableData; side: "UP" | "DOWN" }[] = [];

  for (const row of tableData) {
    if (!row.upDifference || !row.downDifference) continue;
    legs.push({ row, side: "UP" }, { row, side: "DOWN" });
  }

  const { done, failed } = await settleWithRetry(legs, ({ row, side }) =>
    getSellFromBalanceForSide({ quote, row, side }),
  );

  return {
    quotes: done
      .map(({ value }) => value)
      .filter((quote): quote is UniswapQuoteTradeResult => !!quote),
    failed: failed.map(({ item, error }): QuoteFailure<OriginalityTableData> => ({ row: item.row, error })),
  };
};

export const getSellAllQuotes = async ({
  quote,
  tableData,
}: {
  quote: OutcomeQuoter;
  tableData: OriginalityTableData[];
}) => {
  const legs: { row: OriginalityTableData; side: TradeSide; balance: bigint; token: Address }[] = [];
  for (const row of tableData) {
    if (row.upBalance) legs.push({ row, side: "UP", balance: row.upBalance, token: row.wrappedTokens[1] });
    if (row.downBalance) {
      legs.push({ row, side: "DOWN", balance: row.downBalance, token: row.wrappedTokens[0] });
    }
  }

  // A sell that fails to quote is retried, then reported: dropped, it left that position unsold
  // under a finished ledger.
  const { done, failed } = await settleWithRetry(legs, ({ row, side, balance, token }) =>
    quote(
            formatUnits(balance, DECIMALS),
      { address: token, symbol: side, decimals: DECIMALS },
      { address: row.collateralToken, symbol: row.repo, decimals: DECIMALS },
      "sell",
    ),
  );

  return {
    quotes: done.map(({ value }) => value),
    failed: failed.map(({ item, error }): QuoteFailure<OriginalityTableData> => ({ row: item.row, error })),
  };
};

export const getOriginalityQuotes = async ({
  quote,
  tableData,
  onProgress,
}: {
  quote: OutcomeQuoter;
  tableData: OriginalityTableData[];
  onProgress?: (current: number) => void;
}) => {
  if (!tableData.length) {
    throw new Error("Quote Error: Amount too small");
  }
  // Counts repositories priced; one that fails every attempt is counted once it is given up on.
  let priced = 0;
  const { done, failed } = await settleWithRetry(tableData, (row) =>
    compareOriginalityQuotes({ quote, row }).then((result) => {
      onProgress?.(++priced);
      return result;
    }),
  );
  if (failed.length) onProgress?.(priced + failed.length);

  return {
    results: done
      .map(({ value }) => value)
      .filter((result): result is OriginalityQuoteResult => !!result),
    failed: failed.map(({ item, error }): QuoteFailure<OriginalityTableData> => ({ row: item, error })),
  };
};
