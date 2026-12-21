import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import type { TradeChain } from "@/lib/outcomeTrade/chains";
import { readEarlierPrices } from "@/lib/outcomeTrade/market";
import { readLimitPool, readOrders, readOutcomeNames, readTokenNames } from "@/lib/outcomeTrade/orderBook";
import type { SeerRef } from "@/utils/seerLinks";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";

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
    queryFn: () => readEarlierPrices(chain, token, chain.collateral.address),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });

/**
 * The trade wallet's limit orders, in every contest: waiting, or filled and not withdrawn. `isUnread`
 * says that nothing is known of them, so that nobody takes it for having none.
 */
export const usePlacedOrders = () => {
  const { tradeExecutor, isCreated } = useTradeWalletStatus();
  const { data, isError, errorUpdateCount } = useQuery({
    enabled: !!tradeExecutor && isCreated,
    queryKey: ["outcomeTrade", "orders", tradeExecutor],
    queryFn: () => readOrders(tradeExecutor!),
    staleTime: 30_000,
    // Someone else's trade can fill one at any moment. A failed read is tried again by itself.
    refetchInterval: (query) => (query.state.data?.length || query.state.status === "error" ? 30_000 : false),
    retry: 1,
  });
  // `isError` is off again each time a first read is repeated. An old "none" counts for nothing either
  // once the newest read failed: an order may have been placed since.
  const isUnread = !data?.length && (isError || (!data && errorUpdateCount > 0));
  return { data, isUnread };
};

/** What this page calls the outcomes: by its own rows, or without any by the orders' tokens */
export const useOutcomeNames = (rows: { name: string; seer: SeerRef }[], tokens: { chainId: number; token: Address }[]) =>
  useQuery({
    queryKey: ["outcomeTrade", "names", ...(rows.length ? rows.map(({ seer }) => seer.id.toLowerCase()) : tokens.map(({ token }) => token))],
    queryFn: () => (rows.length ? readOutcomeNames(rows) : readTokenNames(tokens)),
    staleTime: Infinity,
  });
