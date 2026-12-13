import { useConvertToAssets } from "@/hooks/useConvertSavingsTokens";
import { useOriginalityMarketsData } from "@/hooks/useOriginalityMarketsData";
import { useZcashMarketsData } from "@/hooks/useZcashMarketsData";
import { CHAIN_ID, TOKENS_BY_CHAIN } from "@/utils/constants";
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
 * normal day) draws the page. The two contests still trading are read beside it and replace their
 * prepared prices as soon as both are in (see ./livePrices).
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
  const zcashQ4 = useZcashMarketsData("zcash-q4", { enabled });
  // Taken over together once neither is being read, so their arrival redraws the page once, not twice
  const [live, setLive] = useState<LivePrices>({});
  if (
    !round3.isFetching &&
    !zcashQ4.isFetching &&
    (live.round3 !== round3.data || live.zcashQ4 !== zcashQ4.data)
  )
    setLive({ round3: round3.data, zcashQ4: zcashQ4.data });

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
  const rate = useConvertToAssets({ asset: TOKENS_BY_CHAIN[CHAIN_ID].USDS, amount: 10n ** 18n });
  const susdsUsd = core.data?.susdsUsd ?? (rate.data === undefined ? undefined : Number(formatUnits(rate.data, 18)));
  const pending = (figures.isPending && chartIds.length > 0) || (susdsUsd === undefined && rate.isPending);

  const data = useMemo(
    () => (raw && built ? applyFigures(built, raw, figures.data, susdsUsd, pending) : undefined),
    [raw, built, figures.data, susdsUsd, pending],
  );

  return { ...core, data } as unknown as UseQueryResult<DeepLive>;
}

