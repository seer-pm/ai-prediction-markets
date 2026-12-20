import { OriginalityRow, OriginalityTableData } from "@/types";
import { ARB_SUM_THRESHOLD, MIN_PRICE } from "@/utils/constants";
import { isSettled } from "@/utils/freshData";
import { ORIGINALITY_ROUND_2, OriginalityRound } from "@/utils/originalityRounds";
import { useCallback, useMemo } from "react";
import { zeroAddress } from "viem";
import { useWalletAccount } from "@/stores/walletHoldStore";
import { getVolumeUntilPrice } from "../lib/trade/getVolumeUntilPrice";
import type { PricesState } from "@/components/contest/OldPricesNotice";
import { useCheckTradeExecutorCreated } from "./useCheckTradeExecutorCreated";
import {
  readOriginalityPricesForRun,
  useOriginalityMarketsData,
  type GetOriginalityMarketsDataApiResult,
} from "./useOriginalityMarketsData";
import { readBalancesForRun, useTokensBalances } from "./useTokensBalances";

type Balances = { [token: string]: bigint } | undefined;
type Predictions = { [repo: string]: OriginalityRow };

const pricesOf = (data: GetOriginalityMarketsDataApiResult | undefined) =>
  data && Object.keys(data.marketsData ?? {}).length ? data : undefined;

/** One row per repository, with how much it takes to move each of its pools to the user's number. */
export const toRows = (
  data: GetOriginalityMarketsDataApiResult,
  repoToPredictionMapping: Predictions,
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
    const sum = (upPrice ?? 0) + (downPrice ?? 0);
    if (sum > 1.15 || sum < 0.85) {
      console.log(sum);
      console.log({
        repo: marketRepo,
        upPrice,
        downPrice,
        upDifference,
        downDifference,
        marketId,
        hasPrediction: true,
        volumeUntilUpPrice,
        volumeUntilDownPrice,
        downBalance: balanceMapping?.[market?.wrappedTokens?.[0] ?? ""],
        upBalance: balanceMapping?.[market?.wrappedTokens?.[1] ?? ""],
        predictedOriginality: prediction.originality,
        wrappedTokens: market?.wrappedTokens ?? [],
        collateralToken: market?.collateralToken ?? zeroAddress,
      });
    }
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

export const useProcessOriginalityPredictions = (
  predictions: OriginalityRow[],
  round: OriginalityRound = ORIGINALITY_ROUND_2,
) => {
  const account = useWalletAccount();
  const { data: checkResult } = useCheckTradeExecutorCreated(account);
  const { data, isLoading, isFetching, error, refetch } = useOriginalityMarketsData(round);
  const tokens = useMemo(
    () => data?.markets?.map((market) => market.wrappedTokens)?.flat(),
    [data?.markets],
  );
  const { data: balances, isLoading: isLoadingBalances } = useTokensBalances(
    checkResult?.predictedAddress,
    tokens,
  );
  const balanceMapping = useMemo(
    () =>
      balances?.reduce(
        (acc, curr, index) => {
          const token = tokens?.[index];
          if (!token) {
            return acc;
          }
          acc[token] = curr;
          return acc;
        },
        {} as { [key: string]: bigint },
      ),
    [balances, tokens],
  );

  const repoToPredictionMapping = useMemo(
    () =>
      predictions.reduce(
        (acc, curr) => {
          acc[curr.repo.replace("https://github.com/", "")] = curr;
          return acc;
        },
        {} as { [key: string]: OriginalityRow },
      ),
    [predictions],
  );

  // Memoized independently of `processedData` below so it stays populated even on
  // renders where that memo bails out (unrelated state changes elsewhere in the tree) —
  // otherwise chart legend labels intermittently render blank.
  const marketIdToRepo = useMemo(() => {
    const mapping: { [key: string]: string } = {};
    for (const [marketRepo, marketPoolData] of Object.entries(data?.marketsData ?? {})) {
      mapping[marketPoolData.id] = marketRepo;
    }
    return mapping;
  }, [data?.marketsData]);

  const processedData = useMemo(
    () => pricesOf(data) && toRows(data!, repoToPredictionMapping, balanceMapping),
    [data, repoToPredictionMapping, balanceMapping],
  );

  // For a run: the same rows, from prices and balances read when it is called
  const holder = checkResult?.predictedAddress;
  const readRows = useCallback(
    async () => {
      const now = await readOriginalityPricesForRun(round);
      return toRows(now, repoToPredictionMapping, await readBalancesForRun(holder, now.markets));
    },
    [round, repoToPredictionMapping, holder],
  );
  const prices: PricesState = {
    asOf: data?.asOf,
    settled: !!data && isSettled(data),
    isFetching,
    error,
    retry: refetch,
  };

  return {
    data: processedData,
    isLoading,
    isFetching,
    isLoadingBalances,
    // Once there are prices a failed refresh does not take them away: `prices` says so beside them
    error: processedData ? null : error,
    prices,
    readRows,
    marketIdToRepo,
  };
};
