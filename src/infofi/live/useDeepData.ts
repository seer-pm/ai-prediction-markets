import { useConvertToAssets } from "@/hooks/useConvertSavingsTokens";
import { CHAIN_ID, TOKENS_BY_CHAIN } from "@/utils/constants";
import { formatUnits } from "viem";
import { fetchAppJson } from "@/utils/common";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useMemo } from "react";
import { applyFigures, buildDeepLive, contestChartMarkets } from "./build";
import { loadChartFigures, loadDeepRaw, MARKETS_SEARCH_URL, type DeepRaw, type FetchFn, type SeerSearchFn } from "./sources";
import type { DeepLive } from "./types";

/** The app's own functions: same origin in production, VITE_WEBSITE_URL on localhost (fetchAppJson). */
const appFetch: FetchFn = (name, params) => fetchAppJson(name, params);

const seerSearch: SeerSearchFn = async (body) => {
  const res = await fetch(MARKETS_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`markets-search ${res.status}`);
  return res.json();
};

const STALE = 5 * 60 * 1000;

/**
 * Live data for the winner's Deep pages: `{ D: { deep }, DT, juror, readAt }`.
 *
 * Two reads. The first (prices, payouts, boards; about 4 MB, most of it the L2 dependency prices)
 * gives the whole object. The second, the pool figures behind each contest's volume and liquidity,
 * is about as big again and only fills `volumeUsd` / `liquidityUsd` (and the juror's), so the page
 * paints without waiting for it; until it lands, and wherever the sUSDS→USD rate cannot be read,
 * those stay null, and `figureNote` tells the renderer which: still reading, or a failed read.
 */
export function useDeepData(opts?: { enabled?: boolean }): UseQueryResult<DeepLive> {
  const enabled = opts?.enabled ?? true;

  const core = useQuery({
    queryKey: ["infofi", "deepLive"],
    enabled,
    staleTime: STALE,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<{ raw: DeepRaw; live: DeepLive }> => {
      const raw = await loadDeepRaw(appFetch, seerSearch);
      return { raw, live: buildDeepLive(raw) };
    },
  });

  const raw = core.data?.raw;
  const chartIds = useMemo(
    () => (raw ? [...new Set(Object.values(contestChartMarkets(raw)).flatMap((s) => s.ids))].sort() : []),
    [raw],
  );
  const figures = useQuery({
    queryKey: ["infofi", "deepLiveFigures", chartIds.join(",")],
    enabled: enabled && chartIds.length > 0,
    staleTime: STALE,
    refetchOnWindowFocus: false,
    queryFn: () => loadChartFigures(appFetch, chartIds),
  });
  // The rate FigureLabel prints dollars with (useSusdsUsdRate), with its load state
  const rate = useConvertToAssets({ asset: TOKENS_BY_CHAIN[CHAIN_ID].USDS, amount: 10n ** 18n });
  const susdsUsd = rate.data === undefined ? undefined : Number(formatUnits(rate.data, 18));
  const pending = (figures.isPending && chartIds.length > 0) || rate.isPending;

  const data = useMemo(
    () => (core.data ? applyFigures(core.data.live, core.data.raw, figures.data, susdsUsd, pending) : undefined),
    [core.data, figures.data, susdsUsd, pending],
  );

  return { ...core, data } as unknown as UseQueryResult<DeepLive>;
}
