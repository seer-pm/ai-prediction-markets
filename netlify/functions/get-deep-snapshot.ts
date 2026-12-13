import { PSM3Abi } from "@/abis/PSM3Abi";
import { chartMarketIds } from "@/infofi/live/chartMarkets";
import {
  type ChartFigure,
  type DeepSnapshot,
  type FetchFn,
  loadDeepRaw,
  MARKETS_SEARCH_URL,
  type SeerSearchFn,
  slimRaw,
  SNAPSHOT_VERSION,
} from "@/infofi/live/sources";
import { CHAIN_ID, collateral, PSM3_ADDRESSES, TOKENS_BY_CHAIN } from "@/utils/constants";
import { createClient } from "@supabase/supabase-js";
import { formatUnits } from "viem";
import getL1MarketsData from "./get-l1-markets-data";
import getL2MarketsData from "./get-l2-markets-data";
import getLeaderboard from "./get-leaderboard";
import getMarketsData from "./get-markets-data";
import getOctantMarketsData from "./get-octant-markets-data";
import getOriginalityMarketsData from "./get-originality-markets-data";
import getOriginalityR3V3MarketsData from "./get-originality-r3-v3-markets-data";
import getProfiles from "./get-profiles";
import getZcashMarketsData from "./get-zcash-markets-data";
import getZcashNu7MarketsData from "./get-zcash-nu7-markets-data";
import { getMarketChartSeriesKey } from "./utils/buildChartSeries";
import { SNAPSHOT_CACHE_HEADERS } from "./utils/cacheHeaders";
import { getCorsHeaders, handleCorsPreflight } from "./utils/cors";
import { publicClient } from "./utils/marketView";

/**
 * Everything Deep's first screen is drawn from, in one small answer.
 *
 * The page used to make these reads itself: about 20 requests and 4 MB before the first contest
 * could be drawn, and as much again for the volumes, so the slowest of them set the pace. Here the
 * same reads (`loadDeepRaw`) run beside each other on the server, against the same functions called
 * in process, and only what the pages print is sent.
 *
 * All or nothing: if a read fails the answer is an uncached 503, the CDN keeps the last good copy,
 * and a page without one falls back to making the reads itself. A partial answer would otherwise
 * stay on screen for everyone until the next rebuild.
 */

const supabase = createClient(process.env.SUPABASE_PROJECT_URL!, process.env.SUPABASE_API_KEY!);

const HANDLERS: Record<string, (req: Request) => Promise<Response>> = {
  "get-markets-data": getMarketsData,
  "get-l1-markets-data": getL1MarketsData,
  "get-l2-markets-data": getL2MarketsData,
  "get-originality-markets-data": getOriginalityMarketsData,
  "get-originality-r3-v3-markets-data": getOriginalityR3V3MarketsData,
  "get-octant-markets-data": getOctantMarketsData,
  "get-zcash-markets-data": getZcashMarketsData,
  "get-zcash-nu7-markets-data": getZcashNu7MarketsData,
  "get-leaderboard": getLeaderboard,
  "get-profiles": getProfiles,
};

/** A sibling function, called in process: no second invocation, and never a cached copy of a copy */
const callFunction: FetchFn = async <T>(name: string, params?: Record<string, string>) => {
  const handler = HANDLERS[name];
  if (!handler) throw new Error(`no such function: ${name}`);
  const search = params ? `?${new URLSearchParams(params)}` : "";
  const response = await handler(new Request(`https://deep.internal/${name}${search}`));
  const body = await response.json();
  if (!response.ok) throw new Error((body as { error?: string }).error ?? `status ${response.status}`);
  return body as T;
};

const seerSearch: SeerSearchFn = async <T>(body: Record<string, unknown>) => {
  const response = await fetch(MARKETS_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`markets-search ${response.status}`);
  return (await response.json()) as T;
};

/** PostgREST takes the keys in the address, so a batch is bounded like get-market-charts' */
const KEYS_PER_READ = 60;

/** The two figures of each stored chart, without its price history */
async function readFigures(marketIds: string[]): Promise<Record<string, ChartFigure>> {
  const batches: string[][] = [];
  for (let i = 0; i < marketIds.length; i += KEYS_PER_READ) batches.push(marketIds.slice(i, i + KEYS_PER_READ));
  const figures: Record<string, ChartFigure> = {};
  await Promise.all(
    batches.map(async (ids) => {
      const { data, error } = await supabase
        .from("key_value")
        .select("marketId:value->>marketId,volume:value->>totalVolumeMarket,liquidity:value->>totalLiquidityMarket")
        .in("key", ids.map((id) => getMarketChartSeriesKey(id, CHAIN_ID)));
      if (error) throw error;
      for (const row of data as unknown as { marketId: string; volume: string | null; liquidity: string | null }[]) {
        figures[row.marketId.toLowerCase()] = {
          totalVolumeMarket: row.volume ?? "",
          totalLiquidityMarket: row.liquidity ?? "",
        };
      }
    }),
  );
  return figures;
}

/** Dollars per sUSDS as the app reads it (useSusdsUsdRate): what the PSM3 quotes in USDS for one */
async function readSusdsUsd(): Promise<number | null> {
  try {
    const out = (await publicClient.readContract({
      address: PSM3_ADDRESSES[CHAIN_ID],
      abi: PSM3Abi,
      functionName: "previewSwapExactIn",
      args: [collateral.address, TOKENS_BY_CHAIN[CHAIN_ID].USDS, 10n ** 18n],
    })) as bigint;
    return Number(formatUnits(out, 18));
  } catch (e) {
    console.log("sUSDS rate:", e);
    return null;
  }
}

/** The juror market's title has a fallback in the page; everything else must be there */
const isOptional = (missing: string) => missing.startsWith("markets-search");

export default async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;
  const corsHeaders = getCorsHeaders(req);
  // Refused before any read is made: no page asks for another version, and each would be a rebuild
  if (new URL(req.url).searchParams.get("v") !== SNAPSHOT_VERSION) {
    return new Response(JSON.stringify({ error: "Unknown version" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });
  }
  const fail = (message: string) =>
    new Response(JSON.stringify({ error: message }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders },
    });

  try {
    const [raw, susdsUsd] = await Promise.all([loadDeepRaw(callFunction, seerSearch), readSusdsUsd()]);
    const failed = raw.missing.filter((missing) => !isOptional(missing));
    if (failed.length) {
      console.log("snapshot not built:", failed.join(" | "));
      return fail("Some of the contests could not be read");
    }
    const snapshot: DeepSnapshot = {
      raw: slimRaw(raw),
      figures: await readFigures(chartMarketIds(raw)),
      susdsUsd,
    };
    return new Response(JSON.stringify(snapshot), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        ...SNAPSHOT_CACHE_HEADERS,
        // Kept across deploys (a deploy otherwise empties the cache, and the next visitor would wait
        // for a rebuild). Its shape is versioned by the request's address: see SNAPSHOT_VERSION.
        "Netlify-Cache-ID": `deep-snapshot-${new URL(req.url).host}`,
        ...corsHeaders,
      },
    });
  } catch (e) {
    console.log(e);
    return fail("Internal server error"); // the details go to the log: an RPC error names its address
  }
};
