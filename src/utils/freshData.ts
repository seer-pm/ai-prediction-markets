import { queryClient } from "@/config/queryClient";
import { fetchAppResponse } from "./appFetch";

/**
 * Reads that the CDN may answer with an older copy while it refreshes the copy behind it.
 *
 * That is what makes a first paint quick, and it would leave a page showing old prices until it is
 * opened again. So a read knows when its answer was made, and one that came back old is asked for
 * once more a few seconds later, when the refresh has landed.
 */

/** When the function made this answer, in ms: now, less the age the CDN gives its copy */
export type Dated<T> = T & { asOf: number };

const REFRESH_LANDS_MS = 8_000;
const ASK_AGAIN_MS = 60_000;
const lastAsked = new Map<string, number>();

export async function fetchDated<T extends object>(
  functionName: string,
  searchParams?: Record<string, string>,
): Promise<Dated<T>> {
  const response = await fetchAppResponse(functionName, searchParams);
  const age = Number(response.headers.get("age")) || 0;
  const asOf = Date.now() - age * 1000;
  return { ...((await response.json()) as T), asOf };
}

/** Refetch `queryKey` once, shortly, if its answer is older than `maxAgeMs`. Never twice in a minute. */
export function refreshIfOld(
  queryKey: readonly unknown[],
  asOf: number,
  maxAgeMs: number,
  delayMs = REFRESH_LANDS_MS,
) {
  const now = Date.now();
  if (now - asOf <= maxAgeMs) return;
  const key = JSON.stringify(queryKey);
  if (now - (lastAsked.get(key) ?? -Infinity) < ASK_AGAIN_MS) return;
  lastAsked.set(key, now);
  setTimeout(() => void queryClient.refetchQueries({ queryKey, exact: true, type: "active" }), delayMs);
}

/** A live contest's prices: at most this old once the page has settled */
export const LIVE_PRICE_MAX_AGE_MS = 90_000;

export async function fetchLivePrices<T extends object>(
  queryKey: readonly unknown[],
  functionName: string,
  searchParams?: Record<string, string>,
): Promise<Dated<T>> {
  const data = await fetchDated<T>(functionName, searchParams);
  refreshIfOld(queryKey, data.asOf, LIVE_PRICE_MAX_AGE_MS);
  return data;
}
