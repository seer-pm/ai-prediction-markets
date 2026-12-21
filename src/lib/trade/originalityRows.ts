import type { GetOriginalityMarketsDataApiResult } from "@/hooks/useOriginalityMarketsData";
import type { OriginalityRow, OriginalityTableData, UniswapQuoteTradeResult } from "@/types";
import { ARB_SUM_THRESHOLD, DECIMALS, MIN_PRICE, VOLUME_MIN } from "@/utils/constants";
import { safeParseUnits } from "@/utils/format";
import { formatUnits, zeroAddress } from "viem";
import { getVolumeUntilPrice } from "./getVolumeUntilPrice";
import { wasHeldBack, type QuoteFailure } from "./settleWithRetry";

/**
 * The row maths of an Up/Down run, with nothing in it that needs a browser: the website's hooks and
 * the command-line script (`agent/`) both import it, so the two size a run the same way.
 */

export type Balances = { [token: string]: bigint } | undefined;
export type OriginalityPredictions = { [repo: string]: OriginalityRow };

/** One row per repository, with how much it takes to move each of its pools to the user's number. */
export const originalityRows = (
  data: GetOriginalityMarketsDataApiResult,
  repoToPredictionMapping: OriginalityPredictions,
  balanceMapping: Balances,
): OriginalityTableData[] =>
  Object.entries(data.marketsData).map(([marketRepo, marketPoolData]) => {
    const prediction = repoToPredictionMapping[marketRepo];
    const { id: marketId, upPrice, downPrice, upPool, downPool } = marketPoolData;
    const market = data.markets.find((market) => market.id === marketId);

    // Prediction-independent arbitrage bounds: when UP+DOWN>1 we can mint a
    // complete set and sell both sides until each pool reaches its
    // proportional share of 1 (target_up = upPrice/sum, target_down = downPrice/sum).
    const sumPrice = (upPrice ?? 0) + (downPrice ?? 0);
    const isArb = sumPrice > 1 + ARB_SUM_THRESHOLD;
    const volumeUntilUpEqual =
      isArb && upPool && upPrice && market
        ? getVolumeUntilPrice(upPool, upPrice / sumPrice, market.wrappedTokens[1], "sell")
        : 0;
    const volumeUntilDownEqual =
      isArb && downPool && downPrice && market
        ? getVolumeUntilPrice(downPool, downPrice / sumPrice, market.wrappedTokens[0], "sell")
        : 0;
    const heldBack = !!(upPool?.partial || downPool?.partial);

    if (!prediction) {
      return {
        repo: marketRepo,
        upPrice,
        downPrice,
        upDifference: null,
        downDifference: null,
        marketId,
        hasPrediction: false,
        volumeUntilUpPrice: 0,
        volumeUntilDownPrice: 0,
        volumeUntilUpEqual,
        volumeUntilDownEqual,
        heldBack,
        downBalance: balanceMapping?.[market?.wrappedTokens?.[0] ?? ""],
        upBalance: balanceMapping?.[market?.wrappedTokens?.[1] ?? ""],
        predictedOriginality: null,
        wrappedTokens: market?.wrappedTokens ?? [],
        collateralToken: market?.collateralToken ?? zeroAddress,
      };
    }
    const upDifference = upPrice ? prediction.originality - upPrice : null;
    const downDifference = downPrice ? 1 - prediction.originality - downPrice : null;
    const volumeUntilUpPrice =
      upPool && upDifference && market
        ? getVolumeUntilPrice(
            upPool,
            Math.max(prediction.originality, MIN_PRICE), //cannot sell to 0 so we set a min price
            market.wrappedTokens[1],
            upDifference > 0 ? "buy" : "sell",
          )
        : 0;
    const volumeUntilDownPrice =
      downPool && downDifference && market
        ? getVolumeUntilPrice(
            downPool,
            Math.max(1 - prediction.originality, MIN_PRICE), //cannot sell to 0 so we set a min price
            market.wrappedTokens[0],
            downDifference > 0 ? "buy" : "sell",
          )
        : 0;
    return {
      repo: marketRepo,
      upPrice,
      downPrice,
      upDifference,
      downDifference,
      marketId,
      hasPrediction: true,
      volumeUntilUpPrice,
      volumeUntilDownPrice,
      volumeUntilUpEqual,
      volumeUntilDownEqual,
      heldBack,
      downBalance: balanceMapping?.[market?.wrappedTokens?.[0] ?? ""],
      upBalance: balanceMapping?.[market?.wrappedTokens?.[1] ?? ""],
      predictedOriginality: prediction.originality,
      wrappedTokens: market?.wrappedTokens ?? [],
      collateralToken: market?.collateralToken ?? zeroAddress,
    };
  });

/**
 * How much of its collateral token this row can put to work — what `compareOriginalityQuotes` would
 * spend given an unlimited budget, mirroring its branches. A row without a number spends nothing. The
 * UP+DOWN>1 arbitrage sells the same number of tokens on both sides. Every other path is bounded by
 * the larger side's volume-until-price, which is collateral for a buy and tokens (so collateral to
 * split) for a sell; a dual buy gives each side half its budget, so it needs twice that.
 */
export const spendCapacity = (row: OriginalityTableData): number => {
  if (!row.hasPrediction || row.heldBack) return 0;
  const setsToSell = Math.min(row.volumeUntilUpEqual, row.volumeUntilDownEqual);
  if (setsToSell >= VOLUME_MIN) return setsToSell;
  if (!row.upDifference || !row.downDifference) return 0;
  const largest = Math.max(row.volumeUntilUpPrice, row.volumeUntilDownPrice);
  if (largest < VOLUME_MIN) return 0;
  return row.upDifference > 0 && row.downDifference > 0 ? 2 * largest : largest;
};

/**
 * The smallest mint, in sUSDS, that gives every tradeable row at least the quote minimum. A mint of
 * `x` yields `x` of each parent outcome token, so the binding group is the largest set of tradeable
 * rows sharing one: 1 in round 2, up to ~33 for a round-3 bundle. `undefined` when nothing trades.
 */
export const getOriginalityMinMint = (tableData: OriginalityTableData[]): number | undefined => {
  const rowsPerToken = new Map<string, number>();
  for (const row of tableData) {
    if (spendCapacity(row) < VOLUME_MIN) continue;
    const key = row.collateralToken.toLowerCase();
    rowsPerToken.set(key, (rowsPerToken.get(key) ?? 0) + 1);
  }
  if (!rowsPerToken.size) return undefined;
  return Math.ceil(VOLUME_MIN * Math.max(...rowsPerToken.values()) * 100) / 100;
};

/**
 * Splits one collateral token's budget among the rows that spend it. Rows are filled smallest
 * capacity first, each taking at most an even share of what is left, so budget a row cannot use
 * passes to the rows that can. What no row can use is then spread evenly rather than held back —
 * capacities are estimates off pool state, and an even split is what this replaced. With one row
 * per token (round 2) that row gets the whole budget, as before.
 */
const allocateBudget = (budget: bigint, capacities: bigint[]): bigint[] => {
  const shares = capacities.map(() => 0n);
  if (!capacities.length) return shares;
  const order = capacities
    .map((_, index) => index)
    .sort((a, b) => (capacities[a] < capacities[b] ? -1 : capacities[a] > capacities[b] ? 1 : 0));
  let remaining = budget;
  order.forEach((index, position) => {
    const evenShare = remaining / BigInt(order.length - position);
    const share = capacities[index] < evenShare ? capacities[index] : evenShare;
    shares[index] = share;
    remaining -= share;
  });
  const surplus = remaining / BigInt(capacities.length);
  return shares.map((share) => share + surplus);
};

/**
 * The rows a run plans with, once the holdings that trade above the number were sold: those tokens
 * are gone and their pools have moved, and each row knows what it may spend (`amount`).
 */
export const budgetOriginalityRows = ({
  tableData,
  amount,
  sellFromBalanceQuotes,
  presaleFailed = [],
}: {
  tableData: OriginalityTableData[];
  amount: string;
  sellFromBalanceQuotes: UniswapQuoteTradeResult[];
  presaleFailed?: QuoteFailure<OriginalityTableData>[];
}): OriginalityTableData[] => {
  const sellTokenMapping = sellFromBalanceQuotes.reduce(
    (acc, result) => {
      acc[result.sellToken.toLowerCase()] = {
        sellAmount: BigInt(result.sellAmount),
        value: BigInt(result.value),
      };
      return acc;
    },
    {} as { [key: string]: { sellAmount: bigint; value: bigint } },
  );
  const mintValue = safeParseUnits(amount, DECIMALS);

  // Splitting `amount` on the parent mints `amount` of EACH parent outcome token, and splitting
  // that on a middle market mints `amount` of each of ITS outcome tokens in turn; a row spends its
  // own collateral token. Where every repo has its own token (round 2, and round 3 through its
  // middle markets) each row gets the whole mint. In the incorrect round-3 set ~33 rows share a
  // bundle token, so that token's mint — and the proceeds of the balance sells above, which land
  // in it too — are divided among the rows that can spend them, by how much each can use. Handing
  // each the whole amount would overdraw it ~33 times over.
  const sellProceedsPerRow: bigint[] = [];
  const adjustedRows = tableData.map((initialRow) => {
    const row = { ...initialRow };
    if (wasHeldBack(initialRow, presaleFailed)) row.heldBack = true;
    let sellProceeds = 0n;
    //update volumeUntilPrice
    for (let i = 0; i < row.wrappedTokens.length; i++) {
      // `sellTokenMapping` is keyed lowercase; MarketView returns checksummed addresses.
      const data = sellTokenMapping[row.wrappedTokens[i].toLowerCase()];
      if (data) {
        sellProceeds += data.value;
        if (i === 0) {
          row.volumeUntilDownPrice =
            row.volumeUntilDownPrice - Number(formatUnits(data.sellAmount, DECIMALS));
          row.downBalance = row.downBalance ? row.downBalance - data.sellAmount : row.downBalance;
        } else {
          row.volumeUntilUpPrice =
            row.volumeUntilUpPrice - Number(formatUnits(data.sellAmount, DECIMALS));
          row.upBalance = row.upBalance ? row.upBalance - data.sellAmount : row.upBalance;
        }
      }
    }
    sellProceedsPerRow.push(sellProceeds);
    return row;
  });

  const rowsPerToken = new Map<string, number[]>();
  adjustedRows.forEach((row, index) => {
    const key = row.collateralToken.toLowerCase();
    rowsPerToken.set(key, [...(rowsPerToken.get(key) ?? []), index]);
  });
  const budgets = adjustedRows.map(() => 0n);
  for (const indexes of rowsPerToken.values()) {
    const spenders = indexes
      .map((index) => ({
        index,
        capacity: safeParseUnits(spendCapacity(adjustedRows[index]).toFixed(DECIMALS), DECIMALS),
      }))
      .filter(({ capacity }) => capacity > 0n);
    const budget = indexes.reduce((sum, index) => sum + sellProceedsPerRow[index], mintValue);
    const shares = allocateBudget(
      budget,
      spenders.map(({ capacity }) => capacity),
    );
    spenders.forEach(({ index }, position) => {
      budgets[index] = shares[position];
    });
  }
  return adjustedRows.map((row, index) => ({
    ...row,
    amount: formatUnits(budgets[index], DECIMALS),
  }));
};
