import { UniswapGraphQLClient } from "@/config/apollo";
import {
  GetPoolsDocument,
  GetPoolsQuery,
  GetPoolsQueryVariables,
  GetPoolTicksDocument,
  GetPoolTicksQuery,
  GetPoolTicksQueryVariables,
} from "@/gql/graphql";
import { PoolInfo } from "@/types";
import { getToken0Token1, isTwoStringsEqual, tickToTokenPrices } from "@/utils/common";
import { CONTEST_FEE_TIER, isContestPool } from "@/utils/contestPools";
import { Address } from "viem";
import { pricesBehindMs } from "./pricesBehind";

type Pool = GetPoolsQuery["pools"][0];
type Tick = PoolInfo["ticks"][0];

/** The most items the index puts in one list. A list this long may have been cut off. */
const PAGE = 1000;
const MAX_PAGES = 10;

/** Every tick of a pool, or null when they do not fit in `MAX_PAGES`. */
async function readAllTicks(pool: Pool): Promise<Tick[] | null> {
  const ticks: Tick[] = [...pool.ticks];
  let last = ticks.length;
  for (let page = 1; last === PAGE; page++) {
    if (page === MAX_PAGES) return null;
    const { data } = await UniswapGraphQLClient.query<GetPoolTicksQuery, GetPoolTicksQueryVariables>({
      query: GetPoolTicksDocument,
      variables: { pool: pool.id, after: ticks[ticks.length - 1].tickIdx },
    });
    if (!data) throw new Error("Pool query failed");
    ticks.push(...data.ticks);
    last = data.ticks.length;
  }
  return ticks;
}

/**
 * The contest pool (see `@/utils/contestPools`) of every outcome of these markets, "Invalid" left
 * out: it is always the last outcome and never has a pool.
 */
export async function readContestPools(
  markets: { wrappedTokens: readonly Address[]; collateralToken: Address }[],
) {
  const { data } = await UniswapGraphQLClient.query<GetPoolsQuery, GetPoolsQueryVariables>({
    query: GetPoolsDocument,
    variables: {
      first: 1000,
      where: {
        or: markets.flatMap(({ wrappedTokens, collateralToken }) =>
          wrappedTokens.slice(0, -1).map((token) => ({
            ...getToken0Token1(token, collateralToken),
            feeTier: String(CONTEST_FEE_TIER),
          })),
        ),
      },
    },
  });
  // A transport failure, not an empty result: a set without pools yet must fall through to null
  // prices rather than throwing.
  if (!data) throw new Error("Pool query failed");

  const pools = await Promise.all(
    data.pools.filter(isContestPool).map(async (pool) => ({ pool, ticks: await readAllTicks(pool) })),
  );
  const byPair = new Map(pools.map((found) => [`${found.pool.token0.id}-${found.pool.token1.id}`, found]));

  return {
    pricesBehindMs: pricesBehindMs(data),
    poolOf(outcome: Address, collateral: Address): (PoolInfo & { price: number }) | null {
      const { token0, token1 } = getToken0Token1(outcome, collateral);
      const found = byPair.get(`${token0}-${token1}`);
      if (!found) return null;
      const { pool, ticks } = found;
      const [price0, price1] = tickToTokenPrices(Number(pool.tick));
      return {
        liquidity: pool.liquidity,
        tick: pool.tick,
        token0: pool.token0.id,
        token1: pool.token1.id,
        ticks: ticks ?? [], // without them nothing can be sized (getVolumeUntilPrice)
        ...(ticks ? {} : { partial: true as const }),
        feeTier: pool.feeTier,
        price: isTwoStringsEqual(outcome, token0) ? price0 : price1,
      };
    },
  };
}
