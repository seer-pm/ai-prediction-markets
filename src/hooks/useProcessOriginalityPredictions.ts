import { OriginalityRow, OriginalityTableData } from "@/types";
import { isSettled } from "@/utils/freshData";
import { matchRepos } from "@/utils/repoNames";
import { ORIGINALITY_ROUND_2, OriginalityRound } from "@/utils/originalityRounds";
import { useCallback, useMemo } from "react";
import { useWalletAccount } from "@/stores/walletHoldStore";
import { originalityRows } from "../lib/trade/originalityRows";
import type { PricesState } from "@/components/contest/OldPricesNotice";
import { useCheckTradeExecutorCreated } from "./useCheckTradeExecutorCreated";
import {
  readOriginalityPricesForRun,
  useOriginalityMarketsData,
  type GetOriginalityMarketsDataApiResult,
} from "./useOriginalityMarketsData";
import { readBalancesForRun, useTokensBalances } from "./useTokensBalances";

const pricesOf = (data: GetOriginalityMarketsDataApiResult | undefined) =>
  data && Object.keys(data.marketsData ?? {}).length ? data : undefined;

/**
 * The rows come from `originalityRows.ts`, shared with the command-line script. Here a pair of prices
 * far from 1 together is also noted in the browser's console.
 */
export const toRows = (...args: Parameters<typeof originalityRows>): OriginalityTableData[] => {
  const rows = originalityRows(...args);
  for (const row of rows) {
    const sum = (row.upPrice ?? 0) + (row.downPrice ?? 0);
    if (row.hasPrediction && (sum > 1.15 || sum < 0.85)) console.log(sum, row);
  }
  return rows;
};

const NONE: string[] = [];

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

  const matched = useMemo(
    () => (pricesOf(data) ? matchRepos(predictions, Object.keys(data!.marketsData)) : undefined),
    [predictions, data],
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
    () => matched && toRows(data!, matched.byRepo, balanceMapping),
    [data, matched, balanceMapping],
  );

  // For a run: the same rows, from prices and balances read when it is called
  const holder = checkResult?.predictedAddress;
  const readRows = useCallback(
    async () => {
      const now = await readOriginalityPricesForRun(round);
      const { byRepo } = matchRepos(predictions, Object.keys(now.marketsData));
      return toRows(now, byRepo, await readBalancesForRun(holder, now.markets));
    },
    [round, predictions, holder],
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
    /** Names in the file that are none of this contest's repositories, once those are known: never traded */
    unknownRepos: matched?.unknown ?? NONE,
    /** How many of the contest's repositories the file has a number for: the most that a run can trade */
    readCount: matched ? Object.keys(matched.byRepo).length : predictions.length,
  };
};
