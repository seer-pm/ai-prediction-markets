/**
 * The read both the first screen (src/FirstScreen.tsx) and the app draw from. Nothing here may
 * import the wallet code (@/config/wagmi): the first screen is up before that has loaded.
 */
import { queryClient } from "@/config/queryClient";
import { fetchAppJson } from "@/utils/appFetch";
import { refreshIfOld } from "@/utils/freshData";
import { queryOptions } from "@tanstack/react-query";
import { chartMarketIds } from "./chartMarkets";
import {
  loadDeepRaw,
  MARKETS_SEARCH_URL,
  SNAPSHOT_VERSION,
  type ChartFigure,
  type DeepRaw,
  type DeepSnapshot,
  type FetchFn,
  type SeerSearchFn,
} from "./sources";

/** The app's own functions: same origin in production, VITE_WEBSITE_URL on localhost (fetchAppJson). */
export const appFetch: FetchFn = (name, params) => fetchAppJson(name, params);

const seerSearch: SeerSearchFn = async (body) => {
  const res = await fetch(MARKETS_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`markets-search ${res.status}`);
  return res.json();
};

export const STALE = 5 * 60 * 1000;
const CORE_KEY = ["infofi", "deepLive"] as const;
export const figuresKey = (chartIds: string[]) => ["infofi", "deepLiveFigures", chartIds.join(",")] as const;

/** Boards and settled contests older than this are asked for once more: a rebuild takes ~10 s */
const SNAPSHOT_MAX_AGE_MS = 20 * 60 * 1000;
const REBUILD_LANDS_MS = 20_000;

/** index.html asks for the prepared answer before the app's code has loaded; used once */
function takeEarlySnapshot(): Promise<Response | null> | undefined {
  const w = window as unknown as { __deepSnapshot?: { v: string; response: Promise<Response | null> } };
  const early = w.__deepSnapshot;
  delete w.__deepSnapshot;
  return early?.v === SNAPSHOT_VERSION ? early.response : undefined;
}

async function loadSnapshot(): Promise<DeepSnapshot> {
  const early = await takeEarlySnapshot();
  const snapshot = early?.ok
    ? ((await early.json()) as DeepSnapshot)
    : await fetchAppJson<DeepSnapshot>("get-deep-snapshot", { v: SNAPSHOT_VERSION });
  if (!snapshot.raw?.readAt || !snapshot.figures) throw new Error("get-deep-snapshot: unexpected answer");
  return snapshot;
}

export interface DeepCore {
  raw: DeepRaw;
  /** From get-deep-snapshot, which brings the pool figures and the rate along */
  prepared: boolean;
  susdsUsd: number | null;
}

export const deepCoreQuery = queryOptions({
  queryKey: CORE_KEY,
  staleTime: STALE,
  refetchOnWindowFocus: false,
  queryFn: async (): Promise<DeepCore> => {
    let snapshot: DeepSnapshot;
    try {
      snapshot = await loadSnapshot();
    } catch (e) {
      console.warn("The prepared answer could not be read, making the reads here:", e);
      return { raw: await loadDeepRaw(appFetch, seerSearch), prepared: false, susdsUsd: null };
    }
    const { raw, figures, susdsUsd = null } = snapshot;
    const made = Date.parse(raw.readAt);
    const key = figuresKey(chartMarketIds(raw));
    // Not over a newer figure: the volume refresh button writes into the same entry
    if ((queryClient.getQueryState(key)?.dataUpdatedAt ?? 0) < made)
      queryClient.setQueryData<Record<string, ChartFigure>>(key, figures, { updatedAt: made });
    refreshIfOld(CORE_KEY, made, SNAPSHOT_MAX_AGE_MS, REBUILD_LANDS_MS);
    return { raw, prepared: true, susdsUsd };
  },
});
