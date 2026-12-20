import { queryClient } from "@/config/queryClient";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { fetchAppResponse } from "./appFetch";
import { TradeError } from "./errors";

/**
 * Reads that the CDN may answer with an older copy while it refreshes the copy behind it.
 *
 * That is what makes a first paint quick, and it would leave a page showing old prices until it is
 * opened again. So a read knows how old its figures are, and one that came back old is asked for
 * again a few seconds later, when the refresh has landed. A run goes further: it never sizes a
 * trade on a copy, it reads the prices itself first (`readPricesForRun`).
 */

/** When the figures in this answer were true, in ms on this browser's clock */
export type Dated<T> = T & { asOf: number };

const REFRESH_LANDS_MS = 8_000;
/** The refresh can take longer than the first wait, so each next one waits longer: 8, 16, 24 s */
const MAX_ASKS = 3;
const ASK_AGAIN_MS = 60_000;
const asked = new Map<string, { times: number; due: number }>();

export async function fetchDated<T extends object>(
  functionName: string,
  searchParams?: Record<string, string>,
  init?: RequestInit,
): Promise<Dated<T>> {
  const response = await fetchAppResponse(functionName, searchParams, init);
  const body = (await response.json()) as T & { pricesBehindMs?: number };
  // Less the age the CDN gives its copy, and less how far the indexer was behind when it was made
  const age = Number(response.headers.get("age")) || 0;
  return { ...body, asOf: Date.now() - age * 1000 - (body.pricesBehindMs ?? 0) };
}

/** Refetch `queryKey` shortly: up to three times in a row, then not again until a quiet minute later */
function askAgain(queryKey: readonly unknown[], delayMs: number) {
  const now = Date.now();
  const key = JSON.stringify(queryKey);
  const last = asked.get(key);
  const times = last && now - last.due < ASK_AGAIN_MS ? last.times : 0;
  if (times >= MAX_ASKS || (last && now < last.due)) return;
  const wait = delayMs * (times + 1);
  asked.set(key, { times: times + 1, due: now + wait });
  setTimeout(() => void queryClient.refetchQueries({ queryKey, exact: true, type: "active" }), wait);
}

/** Refetch `queryKey` shortly if its answer is older than `maxAgeMs` */
export function refreshIfOld(
  queryKey: readonly unknown[],
  asOf: number,
  maxAgeMs: number,
  delayMs = REFRESH_LANDS_MS,
) {
  if (Date.now() - asOf > maxAgeMs) askAgain(queryKey, delayMs);
}

/** A live contest's prices: a page showing older ones asks again, and a run refuses them */
export const LIVE_PRICE_MAX_AGE_MS = 90_000;
/** The CDN never serves a copy older than 12 minutes (EDGE_CACHE_HEADERS) */
const CDN_COPY_MAX_AGE_MS = 15 * 60_000;
/** Past the CDN: the function reads the prices for this request (netlify/functions/utils/cacheHeaders) */
const FRESH = { fresh: "1" };

/** Read before the user's own last trade, which moved them */
export const isFromBeforeOwnTrade = (asOf: number) => asOf < useOwnTradeStore.getState().at;

/** Every market has paid out, so its prices do not move any more */
export function isSettled(data: object): boolean {
  const { markets } = data as { markets?: { marketStatus?: string }[] };
  return !!markets?.length && markets.every((market) => market.marketStatus === "closed");
}

export async function fetchLivePrices<T extends object>(
  queryKey: readonly unknown[],
  functionName: string,
  searchParams?: Record<string, string>,
): Promise<Dated<T>> {
  // After a trade of the user's own the CDN's copy may still show the prices from before it
  const tradedLately = Date.now() - useOwnTradeStore.getState().at < CDN_COPY_MAX_AGE_MS;
  const data = await fetchDated<T>(functionName, tradedLately ? { ...searchParams, ...FRESH } : searchParams);
  // Never step back: a copy that is older than what the page already shows is left out
  const held = queryClient.getQueryData<Dated<T>>(queryKey);
  const newest = held && held.asOf > data.asOf && held.asOf <= Date.now() ? held : data;
  if (isSettled(newest)) return newest; // final: any copy says the same
  if (isFromBeforeOwnTrade(newest.asOf)) askAgain(queryKey, REFRESH_LANDS_MS);
  else refreshIfOld(queryKey, newest.asOf, LIVE_PRICE_MAX_AGE_MS);
  return newest;
}

const RUN_READS = 4;
const RUN_READ_WAIT_MS = 4_000;
const RUN_READ_TIMEOUT_MS = 20_000;

/**
 * The prices a run works its sizes out from, read for it there and then. Sizes are "how much moves
 * this pool to your number", so a run on old prices buys or sells past it; showing their age would
 * only warn about that. Throws, before anything is signed or sent, when what can be read is over a
 * minute and a half old or from before the user's own last trade.
 */
export async function readPricesForRun<T extends object>(
  queryKey: readonly unknown[],
  functionName: string,
  searchParams?: Record<string, string>,
): Promise<Dated<T>> {
  let reason = "";
  for (let read = 0; read < RUN_READS; read++) {
    if (read) await new Promise((resolve) => setTimeout(resolve, RUN_READ_WAIT_MS));
    try {
      const data = await fetchDated<T>(functionName, { ...searchParams, ...FRESH }, {
        signal: AbortSignal.timeout(RUN_READ_TIMEOUT_MS),
      });
      if (isFromBeforeOwnTrade(data.asOf)) {
        reason = "The newest prices available are still from before your last trade.";
      } else if (Date.now() - data.asOf > LIVE_PRICE_MAX_AGE_MS) {
        reason = `The newest prices available are ${Math.round((Date.now() - data.asOf) / 60_000)} minutes old.`;
      } else {
        queryClient.setQueryData(queryKey, data);
        return data;
      }
    } catch (e) {
      console.warn("The prices could not be read for the run:", e);
      reason = "The current prices could not be read.";
    }
  }
  throw new TradeError(
    `${reason} Nothing was traded.`,
    "The run works out how much to trade from the prices, so it needs current ones. Try again in a minute.",
  );
}

/** Long enough for the indexer to have the trade's block */
const TRADE_INDEXED_MS = 3_000;

/** The contests whose prices still move; the mark below covers them both */
const LIVE_PRICE_QUERIES = ["fetchOriginalityMarketsData", "fetchZcashMarketsData"];

/**
 * After a trade, sell-all or redeem of the user's own: every price read before now is marked as from
 * before it, and read again, the other live contest's too: its page would otherwise go on saying so
 * until it is asked to try again. One that stopped (`error`) counts only if something
 * of it had gone out: otherwise the notice would speak of a trade that never was. The Buy/Sell box,
 * which does not know which contest it is in, gives no name.
 */
export function refreshAfterOwnTrade(queryName?: string, error?: unknown) {
  const { sent, mark } = useOwnTradeStore.getState();
  if (!error || sent) {
    mark();
    asked.clear();
  }
  setTimeout(() => {
    for (const name of new Set([...(queryName ? [queryName] : []), ...LIVE_PRICE_QUERIES])) {
      void queryClient.refetchQueries({ queryKey: [name] });
    }
  }, TRADE_INDEXED_MS);
}
