import { zcashRows } from "@/lib/trade/zcashRows";
import { ZcashRow } from "@/types";
import { isSettled } from "@/utils/freshData";
import type { ZcashRoundId } from "@/utils/zcashRounds";
import { useCallback, useMemo } from "react";
import { useWalletAccount } from "@/stores/walletHoldStore";
import type { PricesState } from "@/components/contest/OldPricesNotice";
import { useCheckTradeExecutorCreated } from "./useCheckTradeExecutorCreated";
import { readBalancesForRun, useTokensBalances } from "./useTokensBalances";
import {
  readZcashPricesForRun,
  useZcashMarketsData,
  type GetZcashMarketsDataApiResult,
} from "./useZcashMarketsData";

const pricesOf = (data: GetZcashMarketsDataApiResult | undefined) =>
  data && Object.keys(data.marketsData ?? {}).length ? data : undefined;

/**
 * Turns a predictions CSV into one row per Zcash proposal.
 *
 * Each market is an independent binary question, so YES and NO target prices sum to 1 *within a
 * market* rather than across the contest. That is the Originality model, not the Octant/L1 one
 * where every outcome competes for a share of a single pot.
 *
 * The CSV carries a probability, so the prediction *is* the price the YES pool is aimed at and its
 * complement is the NO target. Nothing is clamped by direction: unlike a yes/no call, a number can
 * legitimately sit above one pool and below the other, and both differences can share a sign when
 * YES+NO is away from 1. `getZcashQuote` is what decides which shape that is.
 */
export const useProcessZcashPredictions = (predictions: ZcashRow[], roundId: ZcashRoundId) => {
  const account = useWalletAccount();
  const { data: checkResult } = useCheckTradeExecutorCreated(account);
  const { data, isLoading, isFetching, error, refetch } = useZcashMarketsData(roundId);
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

  const projectToPredictionMapping = useMemo(
    () =>
      predictions.reduce(
        (acc, curr) => {
          acc[curr.project.toLowerCase()] = curr;
          return acc;
        },
        {} as { [key: string]: ZcashRow },
      ),
    [predictions],
  );

  // Memoized independently of `processedData` below so it stays populated even on
  // renders where that memo bails out (unrelated state changes elsewhere in the tree) —
  // otherwise chart legend labels intermittently render blank.
  const marketIdToProject = useMemo(() => {
    const mapping: { [key: string]: string } = {};
    for (const [project, marketPoolData] of Object.entries(data?.marketsData ?? {})) {
      mapping[marketPoolData.id] = project;
    }
    return mapping;
  }, [data?.marketsData]);

  const processedData = useMemo(
    () => pricesOf(data) && zcashRows(data!, projectToPredictionMapping, balanceMapping, roundId),
    [data, projectToPredictionMapping, balanceMapping, roundId],
  );

  // For a run: the same rows, from prices and balances read when it is called
  const holder = checkResult?.predictedAddress;
  const readRows = useCallback(
    async () => {
      const now = await readZcashPricesForRun(roundId);
      return zcashRows(now, projectToPredictionMapping, await readBalancesForRun(holder, now.markets), roundId);
    },
    [projectToPredictionMapping, holder, roundId],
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
    marketIdToProject,
  };
};
