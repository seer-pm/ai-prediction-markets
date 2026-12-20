import { PoolInfo } from "@/types";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import { isZcashRoundId, ZCASH_ROUNDS } from "@/utils/zcashRounds";
import { Address } from "viem";
import { livePriceHeaders } from "./utils/cacheHeaders";
import { readContestPools } from "./utils/contestPools";
import { getCorsHeaders, handleCorsPreflight } from "./utils/cors";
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

    const pools = await readContestPools(markets);

    // Keyed by proposal title, which is what the predictions CSV joins on. The order of
    // the round's `markets` and of `markets` match because the multicall preserves input order.
    const projectToPriceMapping = markets.reduce(
      (mapping, market, index) => {
        const yesPool = pools.poolOf(market.wrappedTokens[YES_INDEX], market.collateralToken);
        const noPool = pools.poolOf(market.wrappedTokens[NO_INDEX], market.collateralToken);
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
        pricesBehindMs: pools.pricesBehindMs,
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
