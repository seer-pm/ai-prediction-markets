import { PoolInfo } from "@/types";
import { isTwoStringsEqual } from "@/utils/common";
import { Address } from "viem";
import { livePriceHeaders } from "./cacheHeaders";
import { readContestPools } from "./contestPools";
import { getCorsHeaders, handleCorsPreflight } from "./cors";
import type { MarketOnChain } from "./marketView";
import type { MiddleMarketOnChain } from "./originalityR3OnChain";

interface OriginalityOnChainSet {
  /** Repo and address of each market, in the order `fetchMarkets` returns them. */
  marketList: readonly { repo: string; address: Address }[];
  fetchParent: () => Promise<MarketOnChain>;
  fetchMarkets: () => Promise<MarketOnChain[]>;
  /** The level between the parent and the repo markets, for a set that has one. */
  fetchMiddleMarkets?: () => Promise<MiddleMarketOnChain[]>;
}

/**
 * Prices for a round-3 Originality set, in the same response shape as
 * `get-originality-markets-data` so the tab and its hooks serve every round unchanged. Both
 * round-3 sets — the corrected one and the first, incorrect one — are served through here.
 *
 * Two things differ from round 2, and both are forced by the chain:
 *  - The markets come from MarketView, not Supabase — the sets postdate Seer's indexer stall.
 *  - The repo is NOT `parent.outcomes[parentOutcome]`. The round-3 parent is a 3-outcome
 *    multi-scalar ("Bundle A/B/C"), and a repo market's `parentOutcome` is a bundle index in the
 *    first set and a slot inside its bundle's middle market in the corrected one — neither names
 *    the repo against this parent. The repo comes from `marketList` instead, which was generated
 *    from the creation log and pairs each market address with its repo.
 */
export async function serveOriginalityOnChainData(
  req: Request,
  { marketList, fetchParent, fetchMarkets, fetchMiddleMarkets }: OriginalityOnChainSet,
): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req);
  try {
    const [parent, markets, middleMarkets] = await Promise.all([
      fetchParent(),
      fetchMarkets(),
      fetchMiddleMarkets?.(),
    ]);

    // Each pool pairs DOWN or UP with the market's own collateral: its bundle token in the first
    // set, its repo token in the corrected one.
    const pools = await readContestPools(markets);

    const repoToPriceMapping: {
      [repo: string]: {
        id: Address;
        upPrice: number | null;
        downPrice: number | null;
        upPool: PoolInfo | null;
        downPool: PoolInfo | null;
      };
    } = {};
    // `fetchMarkets` returns markets in `marketList` order.
    markets.forEach((market, index) => {
      const entry = marketList[index];
      if (!entry || !isTwoStringsEqual(entry.address, market.id)) {
        throw new Error(`market ${market.id} does not match the market list at ${index}`);
      }
      // wrappedTokens order is [DOWN, UP, Invalid].
      const downPool = pools.poolOf(market.wrappedTokens[0], market.collateralToken);
      const upPool = pools.poolOf(market.wrappedTokens[1], market.collateralToken);
      repoToPriceMapping[entry.repo] = {
        id: market.id,
        upPrice: upPool?.price ?? null,
        upPool,
        downPrice: downPool?.price ?? null,
        downPool,
      };
    });

    return new Response(
      JSON.stringify({
        marketsData: repoToPriceMapping,
        markets: markets.map(({ id, wrappedTokens, collateralToken, parentOutcome, marketStatus }) => ({
          id,
          wrappedTokens,
          collateralToken,
          parentOutcome,
          marketStatus,
        })),
        parentWrappedTokens: parent.wrappedTokens,
        parentMarketStatus: parent.marketStatus,
        // Tokens are static in the round's market list; only whether each has settled is live.
        middleMarkets: middleMarkets?.map(({ id, payoutReported }) => ({ id, payoutReported })),
        pricesBehindMs: pools.pricesBehindMs,
      }),
      {
        status: 200,
        headers: {
          ...livePriceHeaders(req, [
            parent.marketStatus,
            ...markets.map((market) => market.marketStatus),
            // The bundles' own payouts are redeemed too, and may land after the rest
            ...(middleMarkets ?? []).map((market) => (market.payoutReported ? "closed" : "open")),
          ]),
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
}
