/**
 * Every live read the Deep pages need, with the fetch itself injected so the same code runs in the
 * browser (the app's own functions, same origin) and in the live check (https://deep.seer.pm).
 *
 * Each source settles on its own: a dead endpoint leaves its slot undefined and its name in
 * `missing`, and only that section of the page goes empty.
 */
// Relative, not "@/": get-deep-snapshot runs this file too, and a function bundle resolves "@/" only
// inside netlify/functions.
import { L1_MARKET_ID } from "../../utils/constants";
import { LEADERBOARD_CONTESTS } from "../../utils/contests";

/** GET a deep netlify function: `fn("get-leaderboard", { scope: "global" })` */
export type FetchFn = <T>(name: string, params?: Record<string, string>) => Promise<T>;
/** POST Seer's markets-search (app.seer.pm) */
export type SeerSearchFn = <T>(body: Record<string, unknown>) => Promise<T>;

type Pool = unknown;

/** get-markets-data (Round 1), get-octant-markets-data: one categorical market */
export interface FlatMarketResponse {
  marketsData: Record<string, { id: string; price: number | null; pool: Pool | null }>;
  wrappedTokens: string[];
  payoutNumerators: string[];
  marketStatus?: string;
}

/** get-l1-markets-data: the parent market and its "Other repositories" child */
export interface L1Response {
  marketsData: Record<string, { id: string; marketId: string; price: number | null; pool: Pool | null }>;
  parentMarket: { id: string; wrappedTokens: string[]; marketStatus: string; payoutNumerators: string[] };
  otherMarket: { id: string; wrappedTokens: string[]; marketStatus: string; payoutNumerators: string[] };
}

/** get-l2-markets-data: one child market per repository, priced per dependency */
export interface L2Response {
  marketsData: Record<string, { id: string; prices: (number | null)[] }>;
  markets: { id: string; outcomes: string[]; payoutReported: boolean; marketStatus?: string }[];
}

/** get-originality-markets-data, get-originality-r3-v3-markets-data: an UP/DOWN pair per repository */
export interface OriginalityResponse {
  marketsData: Record<string, { id: string; upPrice: number | null; downPrice: number | null }>;
  markets: { id: string; marketStatus?: string }[];
  parentWrappedTokens: string[];
  parentMarketStatus?: string;
}

/** get-zcash-markets-data[?round=zcash-q4]: a YES/NO market per proposal */
export interface ZcashResponse {
  marketsData: Record<string, { id: string; yesPrice: number | null; noPrice: number | null }>;
  markets: { id: string; payoutReported: boolean; payoutNumerators: string[]; marketStatus?: string }[];
}

/** get-zcash-nu7-markets-data: five categorical ballot questions */
export interface Nu7Response {
  markets: {
    id: string;
    marketName: string;
    outcomes: string[];
    payoutReported: boolean;
    payoutNumerators: string[];
    marketStatus?: string;
    shortName: string;
    topic: string;
    prices: (number | null)[];
  }[];
}

export interface BoardResponse {
  updatedAt: string | null;
  total: number;
  rows: {
    rank: number;
    address: string;
    pnl: number;
    volume: number;
    roi: number | null;
    marketCount: number;
    mergedWallets?: string[];
  }[];
}

export interface SeerSearchResponse {
  markets: { id: string; marketName: string; chainId: number; url: string }[];
}

export interface DeepRaw {
  round1?: FlatMarketResponse;
  l1?: L1Response;
  l2?: L2Response;
  round2?: OriginalityResponse;
  round3?: OriginalityResponse;
  octant?: FlatMarketResponse;
  zcash?: ZcashResponse;
  zcashQ4?: ZcashResponse;
  nu7?: Nu7Response;
  board?: BoardResponse;
  boards: Record<string, BoardResponse>;
  profiles: Record<string, { displayName?: string }>;
  /** Only the juror market's title comes from here */
  l1Search?: SeerSearchResponse;
  missing: string[];
  /** ms per source, for the live check */
  timings: Record<string, number>;
  readAt: string;
}

const BOARD_LIMIT = "200";
const PROFILES_PER_REQUEST = 200; // get-profiles' MAX_ADDRESSES

export const MARKETS_SEARCH_URL = "https://app.seer.pm/.netlify/functions/markets-search";

export async function loadDeepRaw(fn: FetchFn, seer?: SeerSearchFn): Promise<DeepRaw> {
  const missing: string[] = [];
  const readAt = new Date().toISOString();
  const timings: Record<string, number> = {};
  const get = <T>(label: string, p: Promise<T>) => {
    const t0 = Date.now();
    return p.then((v) => {
      timings[label] = Date.now() - t0;
      return v;
    }).catch((e: unknown) => {
      missing.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    });
  };
  const board = (scope: string) =>
    fn<BoardResponse>("get-leaderboard", { scope, period: "all", sortBy: "pnl", limit: BOARD_LIMIT });

  const boardIds = LEADERBOARD_CONTESTS.map((c) => c.id);
  const [round1, l1, l2, round2, round3, octant, zcash, zcashQ4, nu7, global, l1Search, ...perContest] =
    await Promise.all([
      get("get-markets-data", fn<FlatMarketResponse>("get-markets-data")),
      get("get-l1-markets-data", fn<L1Response>("get-l1-markets-data")),
      get("get-l2-markets-data", fn<L2Response>("get-l2-markets-data")),
      get("get-originality-markets-data", fn<OriginalityResponse>("get-originality-markets-data")),
      get("get-originality-r3-v3-markets-data", fn<OriginalityResponse>("get-originality-r3-v3-markets-data")),
      get("get-octant-markets-data", fn<FlatMarketResponse>("get-octant-markets-data")),
      get("get-zcash-markets-data", fn<ZcashResponse>("get-zcash-markets-data")),
      get("get-zcash-markets-data?round=zcash-q4", fn<ZcashResponse>("get-zcash-markets-data", { round: "zcash-q4" })),
      get("get-zcash-nu7-markets-data", fn<Nu7Response>("get-zcash-nu7-markets-data")),
      get("get-leaderboard?scope=global", board("global")),
      seer
        ? get(
            "markets-search (juror market title)",
            seer<SeerSearchResponse>({ marketIds: [L1_MARKET_ID], chainsList: ["10"] }),
          )
        : Promise.resolve(undefined),
      ...boardIds.map((id) => get(`get-leaderboard?scope=${id}`, board(id))),
    ]);

  // A total outage (offline, or localhost without the proxy) is an error, not an empty page
  if (![round1, l1, l2, round2, round3, octant, zcash, zcashQ4, nu7].some(Boolean))
    throw new Error(`No Deep market data could be read: ${missing.join(" | ")}`);

  const boards: Record<string, BoardResponse> = {};
  boardIds.forEach((id, i) => {
    if (perContest[i]) boards[id] = perContest[i] as BoardResponse;
  });

  // Profile names for every address on the boards, in one or two batched reads.
  const addresses = [
    ...new Set(
      [global as BoardResponse | undefined, ...Object.values(boards)]
        .flatMap((b) => b?.rows ?? [])
        .map((r) => r.address.toLowerCase()),
    ),
  ].sort();
  const profiles: Record<string, { displayName?: string }> = {};
  for (let i = 0; i < addresses.length; i += PROFILES_PER_REQUEST) {
    const res = await get(
      "get-profiles",
      fn<{ profiles: Record<string, { displayName?: string }> }>("get-profiles", {
        addresses: addresses.slice(i, i + PROFILES_PER_REQUEST).join(","),
      }),
    );
    Object.assign(profiles, res?.profiles ?? {});
  }

  return {
    round1,
    l1,
    l2,
    round2,
    round3,
    octant,
    zcash,
    zcashQ4,
    nu7,
    board: global as BoardResponse | undefined,
    boards,
    profiles,
    l1Search: l1Search as SeerSearchResponse | undefined,
    missing,
    timings,
    readAt,
  };
}

/* ---------- The prepared answer (netlify/functions/get-deep-snapshot) ---------- */

/**
 * The shape the page and the function agree on. It is in the request's address, so after a change of
 * shape a page never receives a copy cached in the old one: raise it with any change to DeepSnapshot.
 */
export const SNAPSHOT_VERSION = "1";

/** Everything the Deep pages draw from, in one answer: about 20 reads made on the server */
export interface DeepSnapshot {
  raw: DeepRaw;
  figures: Record<string, ChartFigure>;
  /** Dollars per sUSDS, read on-chain; null when it could not be, and the page reads it itself */
  susdsUsd: number | null;
}

/**
 * The reads without what the pages never look at: the pools behind each price (every one with its
 * whole tick list), token lists and the like. That is nearly all of the weight.
 */
export function slimRaw(raw: DeepRaw): DeepRaw {
  const map = <T, U>(o: Record<string, T>, f: (v: T) => U) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)])) as Record<string, U>;
  const flat = (r?: FlatMarketResponse): FlatMarketResponse | undefined =>
    r && {
      marketsData: map(r.marketsData, ({ id, price }) => ({ id, price, pool: null })),
      wrappedTokens: r.wrappedTokens,
      payoutNumerators: r.payoutNumerators,
      marketStatus: r.marketStatus,
    };
  const level = ({ id, wrappedTokens, marketStatus, payoutNumerators }: L1Response["parentMarket"]) => ({
    id,
    wrappedTokens,
    marketStatus,
    payoutNumerators,
  });
  const originality = (r?: OriginalityResponse): OriginalityResponse | undefined =>
    r && {
      marketsData: map(r.marketsData, ({ id, upPrice, downPrice }) => ({ id, upPrice, downPrice })),
      markets: r.markets.map(({ id, marketStatus }) => ({ id, marketStatus })),
      parentWrappedTokens: r.parentWrappedTokens,
      parentMarketStatus: r.parentMarketStatus,
    };
  const zcash = (r?: ZcashResponse): ZcashResponse | undefined =>
    r && {
      marketsData: map(r.marketsData, ({ id, yesPrice, noPrice }) => ({ id, yesPrice, noPrice })),
      markets: r.markets.map(({ id, payoutReported, payoutNumerators, marketStatus }) => ({
        id,
        payoutReported,
        payoutNumerators,
        marketStatus,
      })),
    };
  return {
    ...raw,
    round1: flat(raw.round1),
    octant: flat(raw.octant),
    l1: raw.l1 && {
      marketsData: map(raw.l1.marketsData, ({ id, marketId, price }) => ({ id, marketId, price, pool: null })),
      parentMarket: level(raw.l1.parentMarket),
      otherMarket: level(raw.l1.otherMarket),
    },
    l2: raw.l2 && {
      marketsData: map(raw.l2.marketsData, ({ id, prices }) => ({ id, prices })),
      markets: raw.l2.markets.map(({ id, outcomes, payoutReported, marketStatus }) => ({
        id,
        outcomes,
        payoutReported,
        marketStatus,
      })),
    },
    round2: originality(raw.round2),
    round3: originality(raw.round3),
    zcash: zcash(raw.zcash),
    zcashQ4: zcash(raw.zcashQ4),
    nu7: raw.nu7 && {
      markets: raw.nu7.markets.map(
        ({ id, marketName, outcomes, payoutReported, payoutNumerators, marketStatus, shortName, topic, prices }) => ({
          id,
          marketName,
          outcomes,
          payoutReported,
          payoutNumerators,
          marketStatus,
          shortName,
          topic,
          prices,
        }),
      ),
    },
    profiles: map(raw.profiles, ({ displayName }) => ({ displayName })),
    l1Search: raw.l1Search && {
      markets: raw.l1Search.markets.map(({ id, marketName, chainId, url }) => ({ id, marketName, chainId, url })),
    },
  };
}

/* ---------- Pool figures: volume and liquidity, as the contest tabs print them ---------- */

/** get-market-charts, per market; series dropped */
export interface ChartFigure {
  totalVolumeMarket: string;
  totalLiquidityMarket: string;
}

const CHART_CHUNK = 40; // get-market-charts' batch cap, as in useMarketCharts

export async function loadChartFigures(fn: FetchFn, marketIds: string[]): Promise<Record<string, ChartFigure>> {
  const ids = [...new Set(marketIds.map((id) => id.toLowerCase()))].sort();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHART_CHUNK) chunks.push(ids.slice(i, i + CHART_CHUNK));
  const results = await Promise.all(
    chunks.map((chunk) => fn<Record<string, ChartFigure>>("get-market-charts", { ids: chunk.join(","), v: "2" })),
  );
  const out: Record<string, ChartFigure> = {};
  for (const r of results)
    for (const [id, c] of Object.entries(r))
      out[id.toLowerCase()] = { totalVolumeMarket: c.totalVolumeMarket, totalLiquidityMarket: c.totalLiquidityMarket };
  return out;
}
