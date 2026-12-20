import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import type { TradeChain } from "@/lib/outcomeTrade/chains";
import { readLimitPool, readOrders, readOutcomeNames } from "@/lib/outcomeTrade/orderBook";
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

/** The trade wallet's limit orders, in every contest: waiting, or filled and not withdrawn */
export const usePlacedOrders = () => {
  const { tradeExecutor, isCreated } = useTradeWalletStatus();
  return useQuery({
    enabled: !!tradeExecutor && isCreated,
    queryKey: ["outcomeTrade", "orders", tradeExecutor],
    queryFn: () => readOrders(tradeExecutor!),
    staleTime: 30_000,
    // Someone else's trade can fill one at any moment
    refetchInterval: (query) => (query.state.data?.length ? 30_000 : false),
    retry: 1,
  });
};

export const useOutcomeNames = (rows: { name: string; seer: SeerRef }[]) =>
  useQuery({
    queryKey: ["outcomeTrade", "names", rows.map(({ seer }) => seer.id.toLowerCase()).join()],
    queryFn: () => readOutcomeNames(rows),
    staleTime: Infinity,
  });
