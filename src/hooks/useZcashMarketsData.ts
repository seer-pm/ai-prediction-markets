import { PoolInfo } from "@/types";
import { fetchLivePrices, readPricesForRun } from "@/utils/freshData";
import type { ZcashRoundId } from "@/utils/zcashRounds";
import { MarketStatus } from "@seer-pm/sdk";
import { useQuery } from "@tanstack/react-query";
import { Address } from "viem";

export interface GetZcashMarketsDataApiResult {
  /** Keyed by proposal title — see `utils/zcashMarkets`. */
  marketsData: {
    [key: string]: {
      id: Address;
      yesPrice: number | null;
      yesPool: PoolInfo | null;
      noPrice: number | null;
      noPool: PoolInfo | null;
    };
  };
  markets: {
    id: Address;
    marketName: string;
    outcomes: string[];
    /** `[YES, NO, INVALID]`. */
    wrappedTokens: Address[];
    collateralToken: Address;
    payoutReported: boolean;
    payoutNumerators: string[];
    marketStatus: MarketStatus;
  }[];
}

const zcashMarketsKey = (roundId: ZcashRoundId) => ["fetchZcashMarketsData", roundId] as const;

// Q3 is asked for without a parameter, as it always was, so a cached edge response stays valid.
const zcashMarketsRequest = (roundId: ZcashRoundId) =>
  [zcashMarketsKey(roundId), "get-zcash-markets-data", roundId === "zcash" ? undefined : { round: roundId }] as const;

const fetchZcashMarketsData = (roundId: ZcashRoundId) =>
  fetchLivePrices<GetZcashMarketsDataApiResult>(...zcashMarketsRequest(roundId));

/** The same read, past every cache, for a run about to size its trades (`readPricesForRun`) */
export const readZcashPricesForRun = (roundId: ZcashRoundId) =>
  readPricesForRun<GetZcashMarketsDataApiResult>(...zcashMarketsRequest(roundId));

export const useZcashMarketsData = (
  roundId: ZcashRoundId,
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
    queryKey: zcashMarketsKey(roundId),
    queryFn: () => fetchZcashMarketsData(roundId),
  });
};
