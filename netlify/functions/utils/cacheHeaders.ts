/**
 * Shared edge cache: serve the cached response instantly, revalidate in the background.
 *
 * `durable` keeps the response in the one store every edge node reads. Without it each node had its
 * own copy, so nearly every visitor was some node's first and waited for the whole rebuild.
 *
 * Nothing user-specific may carry any of these: whatever is returned goes to every visitor.
 */

/**
 * Prices of contests still trading. Served for at most 12 minutes after they were read (11 before),
 * and `scheduled-warm-deep` asks for them every 10, so there is always a copy. A page that receives
 * an older copy asks again a few seconds later, once the refresh behind it has landed (see
 * `refreshIfOld` in src/utils/freshData.ts): keep the window short all the same, it is what a first
 * paint can show.
 */
export const EDGE_CACHE_HEADERS: Record<string, string> = {
  "Netlify-CDN-Cache-Control": "public, durable, max-age=60, stale-while-revalidate=660",
};

/**
 * A contest whose every market has paid out. Its result is final and its pools idle, so a day-old
 * copy says the same thing. Decided from the markets' own status (`marketsCacheHeaders`), never from
 * the app's `finished` flag: until the last market closes, the Redeem button still hangs on this.
 */
export const SETTLED_CACHE_HEADERS: Record<string, string> = {
  "Netlify-CDN-Cache-Control": "public, durable, max-age=600, stale-while-revalidate=86400",
};

const allSettled = (statuses: readonly (string | undefined)[]) =>
  statuses.length > 0 && statuses.every((status) => status === "closed");

export function marketsCacheHeaders(statuses: readonly (string | undefined)[]): Record<string, string> {
  return allSettled(statuses) ? SETTLED_CACHE_HEADERS : EDGE_CACHE_HEADERS;
}

/**
 * The same, for a request that may ask for the prices as they are now (`?fresh=1`): what a run sizes
 * its trades on, and what a page shows after the user's own trade. That answer is kept nowhere.
 */
export function livePriceHeaders(req: Request, statuses: readonly (string | undefined)[]): Record<string, string> {
  if (new URL(req.url).searchParams.has("fresh")) return { "Cache-Control": "no-store" };
  return marketsCacheHeaders(statuses);
}

/**
 * The one answer Deep's first screen is drawn from (`get-deep-snapshot`). Rebuilt at most every five
 * minutes; the long tail only means a quiet night does not leave the next visitor waiting, and the
 * page replaces the live contests' prices straight away.
 */
export const SNAPSHOT_CACHE_HEADERS: Record<string, string> = {
  // One copy per version, whatever else is in the address: the CDN otherwise keeps a copy for every
  // made-up parameter, and building one is the heaviest thing this site does.
  "Netlify-Vary": "query=v",
  "Netlify-CDN-Cache-Control": "public, durable, max-age=300, stale-while-revalidate=86400",
};

/**
 * Charts additionally get a plain `Cache-Control` — but one that revalidates every time.
 *
 * The browser used to hold these for a minute, back when a remount meant a fresh request and the
 * cheapest fix was to let the HTTP cache absorb it. The client now keeps chart history in IndexedDB
 * indefinitely and only ever fetches to *replace* what it is already showing (see
 * `useMarketCharts`), so a second cache in front of that one has nothing left to save — it only
 * decides how old the replacement is allowed to be. `stale-while-revalidate` was actively wrong
 * here: it hands back the stale body and refreshes the browser's copy for next time, which leaves
 * the rendered chart permanently one fetch behind.
 *
 * The edge still serves instantly and revalidates behind itself, so revalidating on every request
 * costs a round trip to the CDN, not a rebuild.
 */
export const CHART_CACHE_HEADERS: Record<string, string> = {
  ...EDGE_CACHE_HEADERS,
  "Cache-Control": "public, max-age=0, must-revalidate",
};
