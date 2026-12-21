import { useLasting } from "@/hooks/useLasting";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import type { TradeChain } from "@/lib/outcomeTrade/chains";
import { readEarlierPrices } from "@/lib/outcomeTrade/market";
import { readLimitPool, readOrders, readOutcomeNames, readTokenNames } from "@/lib/outcomeTrade/orderBook";
import type { SeerRef } from "@/utils/seerLinks";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";

/**
 * A read that takes longer counts as failed, and a new one starts. Not shorter: with a first provider that
 * never answers, the orders still come from the next one, after 83 seconds when this was measured.
 */
const TIME_LIMIT = 120_000;
class TooSlowError extends Error {}

function inTime<T>(read: Promise<T>) {
  let timer: ReturnType<typeof setTimeout>;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TooSlowError("The read took too long.")), TIME_LIMIT);
  });
  return Promise.race([read, tooSlow]).finally(() => clearTimeout(timer));
}
/** Once more at once, unless it took too long: then the interval's next try is soon enough */
const retry = (failures: number, error: Error) => failures < 1 && !(error instanceof TooSlowError);

/** The outcome's limit-order pool, `null` where there is none to place an order in */
export const useLimitPool = (chain: TradeChain, token: Address) =>
  useQuery({
    queryKey: ["outcomeTrade", "limitPool", chain.id, token],
    queryFn: () => readLimitPool(chain, token, chain.collateral.address),
    staleTime: 0,
    refetchInterval: 15_000,
    retry: 1,
  });

/** What a share cost in the contest's own pool half an hour and six hours ago */
export const useEarlierPrices = (chain: TradeChain, token: Address) =>
  useQuery({
    queryKey: ["outcomeTrade", "earlier", chain.id, token],
    queryFn: () => inTime(readEarlierPrices(chain, token, chain.collateral.address)),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry,
  });

/**
 * The trade wallet's limit orders, in every contest: waiting, or filled and not withdrawn. `isUnread`
 * says that nothing is known of them, so that nobody takes it for having none. `isLooking` says that they are
 * still being read, `isSlow` that this takes longer than it should.
 */
export const usePlacedOrders = () => {
  const { tradeExecutor, isCreated } = useTradeWalletStatus();
  const isOn = !!tradeExecutor && isCreated;
  const { data, isError, errorUpdateCount, fetchStatus } = useQuery({
    enabled: isOn,
    queryKey: ["outcomeTrade", "orders", tradeExecutor],
    queryFn: () => inTime(readOrders(tradeExecutor!)),
    staleTime: 30_000,
    // Someone else's trade can fill one at any moment. A failed read is tried again by itself.
    refetchInterval: (query) => (query.state.data?.length || query.state.status === "error" ? 30_000 : false),
    retry,
  });
  // `isError` is off again each time a first read is repeated. An old "none" counts for nothing either
  // once the newest read failed: an order may have been placed since.
  const isUnread = !data?.length && (isError || (!data && errorUpdateCount > 0));
  // Not `isFetching`: a read that waits for the network to come back is not over either
  const isReading = isOn && !isUnread && !data?.length && fetchStatus !== "idle";
  const isSlow = useLasting(isReading, 3000);
  return { data, isUnread, isLooking: isSlow || (isReading && !data), isSlow };
};

/** What this page calls the outcomes: by its own rows, or without any by the orders' tokens */
export const useOutcomeNames = (rows: { name: string; seer: SeerRef }[], tokens: { chainId: number; token: Address }[]) =>
  useQuery({
    queryKey: ["outcomeTrade", "names", ...(rows.length ? rows.map(({ seer }) => seer.id.toLowerCase()) : tokens.map(({ token }) => token))],
    queryFn: () => (rows.length ? readOutcomeNames(rows) : readTokenNames(tokens)),
    staleTime: Infinity,
  });
