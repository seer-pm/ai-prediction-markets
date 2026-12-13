import { UniswapGraphQLClient } from "@/config/apollo";
import { GetPoolsDocument, GetPoolsQuery, GetPoolsQueryVariables } from "@/gql/graphql";
import { PoolInfo } from "@/types";
import { getToken0Token1, isTwoStringsEqual, tickToTokenPrices } from "@/utils/common";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import { isZcashRoundId, ZCASH_ROUNDS } from "@/utils/zcashRounds";
import { Address } from "viem";
import { livePriceHeaders } from "./utils/cacheHeaders";
import { getCorsHeaders, handleCorsPreflight } from "./utils/cors";
import { pricesBehindMs } from "./utils/pricesBehind";
import { fetchZcashMarketsOnChain } from "./utils/zcashOnChain";

export default async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req);
  try {
    // `?round=zcash-q4` for Grants Round 2; no parameter is Q3, as before rounds existed.
    const roundParam = new URL(req.url).searchParams.get("round") ?? "zcash";
    if (!isZcashRoundId(roundParam)) {
      return new Response(JSON.stringify({ error: `Unknown Zcash round "${roundParam}"` }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }
    const ballot = ZCASH_ROUNDS[roundParam].markets;
    const markets = await fetchZcashMarketsOnChain(roundParam);

    const queryResult = await UniswapGraphQLClient.query<GetPoolsQuery, GetPoolsQueryVariables>({
      query: GetPoolsDocument,
      variables: {
        first: 1000,
        where: {
          // Invalid is never seeded with liquidity, so only YES and NO are priced.
          or: markets.flatMap(({ wrappedTokens, collateralToken }) =>
            wrappedTokens.slice(0, -1).map((token) => getToken0Token1(token, collateralToken)),
          ),
        },
      },
    });

    // A transport failure, not an empty result: no liquidity has been seeded yet, so `pools: []`
    // is the expected answer today and must fall through to null prices rather than throwing.
    if (!queryResult.data) {
      throw { message: "Pool query failed" };
    }

    const pools = queryResult.data.pools;
    //we only use the pool with highest liquidity for each pair
    const tokenPairToPoolMapping = pools.reduce(
      (acc, pool) => {
        const numLiquidity = Number(pool.liquidity);
        const mappingKey = `${pool.token0.id}-${pool.token1.id}`;
        if (!acc[mappingKey] || numLiquidity > Number(acc[mappingKey].liquidity)) {
          acc[mappingKey] = pool;
        }
        return acc;
      },
      {} as { [key: string]: GetPoolsQuery["pools"][0] },
    );

    const getPoolByTokenPair = (outcome: Address, collateral: Address) => {
      const { token0, token1 } = getToken0Token1(outcome, collateral);
      const tokenPairMappingKey = `${token0}-${token1}`;
      const pool = tokenPairToPoolMapping[tokenPairMappingKey];
      if (!pool) return null;
      const {
        tick,
        ticks,
        liquidity,
        feeTier,
        token0: { id: poolToken0Id },
        token1: { id: poolToken1Id },
      } = pool;
      const [price0, price1] = tickToTokenPrices(Number(tick));
      const price = isTwoStringsEqual(outcome, token0) ? price0 : price1;
      return { liquidity, tick, token0: poolToken0Id, token1: poolToken1Id, ticks, feeTier, price };
    };

    // Keyed by proposal title, which is what the predictions CSV joins on. The order of
    // the round's `markets` and of `markets` match because the multicall preserves input order.
    const projectToPriceMapping = markets.reduce(
      (mapping, market, index) => {
        const yesPool = getPoolByTokenPair(market.wrappedTokens[YES_INDEX], market.collateralToken);
        const noPool = getPoolByTokenPair(market.wrappedTokens[NO_INDEX], market.collateralToken);
        mapping[ballot[index].title] = {
          id: market.id,
          yesPrice: yesPool?.price ?? null,
          yesPool,
          noPrice: noPool?.price ?? null,
          noPool,
        };
        return mapping;
      },
      {} as {
        [key: string]: {
          id: Address;
          yesPrice: number | null;
          noPrice: number | null;
          yesPool: PoolInfo | null;
          noPool: PoolInfo | null;
        };
      },
    );

    return new Response(
      JSON.stringify({
        marketsData: projectToPriceMapping,
        markets,
        pricesBehindMs: pricesBehindMs(queryResult.data),
      }),
      {
        status: 200,
        headers: {
          ...livePriceHeaders(req, markets.map((market) => market.marketStatus)),
          ...corsHeaders,
        },
      },
    );
  } catch (e: unknown) {
    console.log(e);
    const message = e instanceof Error ? e.message : "Internal server error";
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        ...corsHeaders,
      },
    });
  }
};
