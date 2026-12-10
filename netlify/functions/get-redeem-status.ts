import { AI_PREDICTION_MARKET_ID } from "@/utils/constants";
import { getCorsHeaders, handleCorsPreflight } from "./utils/cors";
import { fetchMarketsOnChain } from "./utils/marketView";
import { MarketStatus } from "@seer-pm/sdk";
import { Address } from "viem";

/**
 * Whether Round 1 has resolved far enough to pay out: `{ isRedeemable }`.
 *
 * Read from the chain (MarketView), like the L1 and Zcash functions. The Supabase row this used to
 * read could not be relied on: the lookup had no `chain_id` filter, so `.single()` failed and every
 * request answered "Market not found", and Seer's indexer stalled on Optimism on 2026-08-29 (see
 * `./utils/marketView`), so its resolution fields can lag the chain anyway.
 */
export default async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req);
  try {
    const [market] = await fetchMarketsOnChain([AI_PREDICTION_MARKET_ID as Address]);
    if (!market) {
      throw { message: "Market not found" };
    }
    const isRedeemable = market.marketStatus === MarketStatus.CLOSED;

    return new Response(JSON.stringify({ isRedeemable }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        ...corsHeaders,
      },
    });
  } catch (e) {
    console.log(e);
    const message = (e as { message?: string } | null)?.message;
    return new Response(JSON.stringify({ error: message || "Internal server error" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        ...corsHeaders,
      },
    });
  }
};
