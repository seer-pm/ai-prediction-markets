import type { GetZcashMarketsDataApiResult } from "@/hooks/useZcashMarketsData";
import type { UniswapQuoteTradeResult, ZcashRow, ZcashTableData } from "@/types";
import { ARB_SUM_THRESHOLD, DECIMALS, MIN_PRICE } from "@/utils/constants";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import { getZcashRoundMarketByTitle, type ZcashRoundId } from "@/utils/zcashRounds";
import { formatUnits, zeroAddress } from "viem";
import { getVolumeUntilPrice } from "./getVolumeUntilPrice";
import { wasHeldBack, type QuoteFailure } from "./settleWithRetry";

/**
 * The row maths of a Zcash grants run, with nothing in it that needs a browser: the website's hooks
 * and the command-line script (`agent/`) both import it, so the two size a run the same way.
 */

export type ZcashBalances = { [token: string]: bigint } | undefined;
export type ZcashPredictions = { [project: string]: ZcashRow };

/** One row per proposal, with how much it takes to move each of its pools to the user's number. */
export const zcashRows = (
  data: GetZcashMarketsDataApiResult,
  projectToPredictionMapping: ZcashPredictions,
  balanceMapping: ZcashBalances,
  roundId: ZcashRoundId,
): ZcashTableData[] =>
  Object.entries(data.marketsData).map(([project, marketPoolData]) => {
    const prediction = projectToPredictionMapping[project.toLowerCase()];
    const { id: marketId, yesPrice, noPrice, yesPool, noPool } = marketPoolData;
    const market = data.markets.find((market) => market.id === marketId);
    const ballot = getZcashRoundMarketByTitle(roundId, project);

    // Prediction-independent arbitrage bounds: when YES+NO>1 we can mint a
    // complete set and sell both sides until each pool reaches its
    // proportional share of 1 (target_yes = yesPrice/sum, target_no = noPrice/sum).
    const sumPrice = (yesPrice ?? 0) + (noPrice ?? 0);
    const isArb = sumPrice > 1 + ARB_SUM_THRESHOLD;
    const volumeUntilYesEqual =
      isArb && yesPool && yesPrice && market
        ? getVolumeUntilPrice(
            yesPool,
            yesPrice / sumPrice,
            market.wrappedTokens[YES_INDEX],
            "sell",
          )
        : 0;
    const volumeUntilNoEqual =
      isArb && noPool && noPrice && market
        ? getVolumeUntilPrice(noPool, noPrice / sumPrice, market.wrappedTokens[NO_INDEX], "sell")
        : 0;

    const base = {
      project,
      applicant: ballot?.applicant ?? "",
      requestedUsd: ballot?.requestedUsd ?? 0,
      tier: ballot?.tier ?? "",
      yesPrice,
      noPrice,
      marketId,
      volumeUntilYesEqual,
      volumeUntilNoEqual,
      heldBack: !!(yesPool?.partial || noPool?.partial),
      yesBalance: balanceMapping?.[market?.wrappedTokens?.[YES_INDEX] ?? ""],
      noBalance: balanceMapping?.[market?.wrappedTokens?.[NO_INDEX] ?? ""],
      wrappedTokens: market?.wrappedTokens ?? [],
      collateralToken: market?.collateralToken ?? zeroAddress,
    };

    if (!prediction) {
      return {
        ...base,
        predictedProbability: null,
        yesDifference: null,
        noDifference: null,
        hasPrediction: false,
        volumeUntilYesPrice: 0,
        volumeUntilNoPrice: 0,
      };
    }

    // The prediction is the YES target price outright. `MIN_PRICE` keeps the bound off the
    // extremes — a pool cannot be sold to 0 — the same guard `useProcessOriginalityPredictions`
    // applies to its scalar pairs.
    const yesTarget = Math.min(Math.max(prediction.probability, MIN_PRICE), 1 - MIN_PRICE);
    const noTarget = 1 - yesTarget;

    const yesDifference = yesPrice === null ? null : yesTarget - yesPrice;
    const noDifference = noPrice === null ? null : noTarget - noPrice;
    // `!= null` rather than a truthiness check: a difference of exactly 0 is a real answer
    // ("this side is already where the number would put it") and must not be confused with "no
    // price".
    const volumeUntilYesPrice =
      yesPool && yesDifference != null && yesDifference !== 0 && market
        ? getVolumeUntilPrice(
            yesPool,
            yesTarget,
            market.wrappedTokens[YES_INDEX],
            yesDifference > 0 ? "buy" : "sell",
          )
        : 0;
    const volumeUntilNoPrice =
      noPool && noDifference != null && noDifference !== 0 && market
        ? getVolumeUntilPrice(
            noPool,
            noTarget,
            market.wrappedTokens[NO_INDEX],
            noDifference > 0 ? "buy" : "sell",
          )
        : 0;

    return {
      ...base,
      predictedProbability: prediction.probability,
      yesDifference,
      noDifference,
      hasPrediction: true,
      volumeUntilYesPrice,
      volumeUntilNoPrice,
    };
  });

/**
 * Takes the tokens sold from balance out of the rows: they are gone and their pools have moved, so
 * the headroom left shrinks by exactly what was sold. What they fetched is kept per market.
 */
export const settleZcashPresale = (
  tableData: ZcashTableData[],
  sellFromBalanceQuotes: UniswapQuoteTradeResult[],
  presaleFailed: QuoteFailure<ZcashTableData>[] = [],
) => {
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

  const proceedsByMarket: { [marketId: string]: bigint } = {};
  const settledTableData = tableData.map((initialRow) => {
    const row = { ...initialRow };
    if (wasHeldBack(initialRow, presaleFailed)) row.heldBack = true;
    for (const index of [YES_INDEX, NO_INDEX]) {
      const token = row.wrappedTokens[index]?.toLowerCase();
      const data = token ? sellTokenMapping[token] : undefined;
      if (!data) continue;

      const sold = Number(formatUnits(data.sellAmount, DECIMALS));
      if (index === YES_INDEX) {
        row.volumeUntilYesPrice = Math.max(0, row.volumeUntilYesPrice - sold);
        row.yesBalance = row.yesBalance ? row.yesBalance - data.sellAmount : row.yesBalance;
      } else {
        row.volumeUntilNoPrice = Math.max(0, row.volumeUntilNoPrice - sold);
        row.noBalance = row.noBalance ? row.noBalance - data.sellAmount : row.noBalance;
      }
      proceedsByMarket[row.marketId] = (proceedsByMarket[row.marketId] ?? 0n) + data.value;
    }
    return row;
  });
  return { settledTableData, proceedsByMarket };
};
