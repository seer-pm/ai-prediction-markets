import { useSusdsUsdRateQuery } from "@/hooks/useConvertSavingsTokens";
import { useOriginalityMarketsData } from "@/hooks/useOriginalityMarketsData";
import { ORIGINALITY_ROUND_3 } from "@/utils/originalityRounds";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { formatUnits } from "viem";
import { applyFigures, buildDeepLive } from "./build";
import { chartMarketIds } from "./chartMarkets";
import { appFetch, deepCoreQuery, figuresKey, STALE } from "./deepCore";
import { withLivePrices, type LivePrices } from "./livePrices";
import { loadChartFigures } from "./sources";
import type { DeepLive } from "./types";

/**
 * Live data for the winner's Deep pages: `{ D: { deep }, DT, juror, readAt }`.
 *
 * One prepared answer (get-deep-snapshot: every read the pages need, a few minutes old at most on a
 * normal day) draws the page. The contest still trading is read beside it and replaces its
 * prepared prices as soon as it is in (see ./livePrices).
 *
 * If the prepared answer cannot be had, the page makes the reads itself, as it did before: the
 * prices, payouts and boards first (about 4 MB), then the pool figures behind each contest's volume
 * and liquidity. Until those land, and wherever the sUSDS→USD rate cannot be read, the figures stay
 * null, and `figureNote` tells the renderer which: still reading, or a failed read.
 */
export function useDeepData(opts?: { enabled?: boolean }): UseQueryResult<DeepLive> {
  const enabled = opts?.enabled ?? true;

  const core = useQuery({ ...deepCoreQuery, enabled });

  const round3 = useOriginalityMarketsData(ORIGINALITY_ROUND_3, { enabled });
  // Taken over once it is no longer being read, so its arrival redraws the page once
  const [live, setLive] = useState<LivePrices>({});
  if (!round3.isFetching && live.round3 !== round3.data) setLive({ round3: round3.data });

  const prepared = core.data?.raw;
  const raw = useMemo(() => prepared && withLivePrices(prepared, live), [prepared, live]);
  const built = useMemo(() => raw && buildDeepLive(raw), [raw]);
  const chartIds = useMemo(() => (raw ? chartMarketIds(raw) : []), [raw]);
  const figures = useQuery({
    queryKey: figuresKey(chartIds),
    // The prepared answer brings them; only the page's own reads leave them to fetch
    enabled: enabled && chartIds.length > 0 && core.data?.prepared === false,
    staleTime: STALE,
    refetchOnWindowFocus: false,
    queryFn: () => loadChartFigures(appFetch, chartIds),
  });
  // The rate FigureLabel prints dollars with (useSusdsUsdRate), with its load state. The prepared
  // answer carries it too; it moves by a cent in a few months, so it is not worth a second drawing.
  const rate = useSusdsUsdRateQuery();
  const susdsUsd = core.data?.susdsUsd ?? (rate.data === undefined ? undefined : Number(formatUnits(rate.data, 18)));
  const pending = (figures.isPending && chartIds.length > 0) || (susdsUsd === undefined && rate.isPending);

  const data = useMemo(
    () => (raw && built ? applyFigures(built, raw, figures.data, susdsUsd, pending) : undefined),
    [raw, built, figures.data, susdsUsd, pending],
  );

  return { ...core, data } as unknown as UseQueryResult<DeepLive>;
}

