import type { TradeChain } from "@/lib/outcomeTrade/chains";
import { readPools, type Outcome } from "@/lib/outcomeTrade/market";
import { isToken0, mainPool, sharePrice } from "@/lib/outcomeTrade/pools";
import { useQuery } from "@tanstack/react-query";

/** Collateral per share of each outcome in the contest's own pool, by the outcome's place in its market */
export const useOutcomePrices = (chain: TradeChain, outcomes: Outcome[]) =>
  useQuery({
    queryKey: ["outcomeTrade", "prices", chain.id, ...outcomes.map(({ token }) => token)],
    queryFn: async () => {
      const collateral = chain.collateral.address;
      const pools = await Promise.all(outcomes.map(({ token }) => readPools(chain, token, collateral)));
      return Object.fromEntries(
        pools.flatMap((found, i) => {
          const pool = mainPool(found);
          return pool ? [[outcomes[i].index, sharePrice(pool.sqrtPriceX96, isToken0(outcomes[i].token, collateral))]] : [];
        }),
      ) as Record<number, number>;
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
