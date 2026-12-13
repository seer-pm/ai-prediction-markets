/**
 * The contests still trading, read again by the page itself.
 *
 * The prepared answer (get-deep-snapshot) is what the page is first drawn from, and it may be some
 * minutes old. That is fine for a contest that has paid out, not for one people trade on, so these
 * are swapped for their own, newer read as soon as it is in.
 */
import { slimRaw, type DeepRaw, type OriginalityResponse, type ZcashResponse } from "./sources";

/**
 * The contests this file refreshes, and the function each is read from. Every live contest must be
 * here (livePrices.test.ts) and be kept warm (netlify/functions/utils/warmPaths.ts).
 */
export const LIVE_SOURCES: Record<string, { name: string; params?: Record<string, string> }> = {
  round3: { name: "get-originality-r3-v3-markets-data" },
  "zcash-q4": { name: "get-zcash-markets-data", params: { round: "zcash-q4" } },
};

/** `asOf` (ms) is when the function made the answer; absent on one persisted by an older build */
export interface LivePrices {
  round3?: OriginalityResponse & { asOf?: number };
  zcashQ4?: ZcashResponse & { asOf?: number };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `raw` with each live contest's newer read in place of the prepared one. A read that is missing,
 * older than `raw`, or says the same is left out; with nothing to change, `raw` itself comes back,
 * so the page is not drawn again for nothing.
 */
export function withLivePrices(raw: DeepRaw, live: LivePrices): DeepRaw {
  const made = Date.parse(raw.readAt);
  const newer = (d?: { asOf?: number }) => !!d?.asOf && d.asOf > made;
  const next = slimRaw({
    ...raw,
    round3: newer(live.round3) ? live.round3 : raw.round3,
    zcashQ4: newer(live.zcashQ4) ? live.zcashQ4 : raw.zcashQ4,
  });
  const before = slimRaw(raw);
  if (same(next.round3, before.round3) && same(next.zcashQ4, before.zcashQ4)) return raw;
  // "Prices read …" names the older of the two: both live contests must be newer to move it
  const readAt =
    newer(live.round3) && newer(live.zcashQ4)
      ? new Date(Math.min(live.round3!.asOf!, live.zcashQ4!.asOf!)).toISOString()
      : raw.readAt;
  return { ...next, readAt };
}
