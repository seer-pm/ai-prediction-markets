import { PoolInfo } from "@/types";
import { fetchLivePrices, readPricesForRun } from "@/utils/freshData";
import { ORIGINALITY_ROUND_2, OriginalityRound } from "@/utils/originalityRounds";
import { MarketStatus } from "@seer-pm/sdk";
import { useQuery } from "@tanstack/react-query";
import { Address } from "viem";

export interface GetOriginalityMarketsDataApiResult {
  marketsData: {
    [key: string]: {
      id: Address;
      upPrice: number | null;
      upPool: PoolInfo | null;
      downPrice: number | null;
      downPool: PoolInfo | null;
    };
  };
  markets: {
    id: Address;
    wrappedTokens: Address[];
    collateralToken: Address;
    parentOutcome: number;
    marketStatus: MarketStatus;
  }[];
  parentWrappedTokens: Address[];
  /** Absent from a snapshot persisted before the field existed; treat that as not settled. */
  parentMarketStatus?: MarketStatus;
  /** Only for a round with a middle level: whether each of those markets has settled. */
  middleMarkets?: { id: Address; payoutReported: boolean }[];
}

/** The same read, past every cache, for a run about to size its trades (`readPricesForRun`) */
export const readOriginalityPricesForRun = (round: OriginalityRound) =>
  readPricesForRun<GetOriginalityMarketsDataApiResult>(round.queryKey, round.dataFunction);

export const useOriginalityMarketsData = (
  round: OriginalityRound = ORIGINALITY_ROUND_2,
  { enabled = true }: { enabled?: boolean } = {},
) => {
  return useQuery({
    enabled,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Persisted data paints immediately and refreshes only once `staleTime` has passed. This used
    // to be `refetchOnMount: "always"` because chart history was stripped out of the persisted
    // snapshot to fit the localStorage quota, making every restore incomplete; charts now live in
    // their own query, so what is restored here is whole.
    refetchInterval: false,
    staleTime: 30 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    queryKey: round.queryKey,
    queryFn: () => fetchLivePrices<GetOriginalityMarketsDataApiResult>(round.queryKey, round.dataFunction),
  });
};
