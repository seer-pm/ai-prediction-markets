import { retryFailedReads } from "@/utils/retryReads";
import { ContestChart } from "@/components/contest/ContestChart";
import { useContest } from "@/components/contest/contestState";
import { FigureLabel } from "@/components/contest/FigureLabel";
import { SegmentedControl } from "@/components/ui";
import { chartLiquidity, chartVolume, liveSeries, useMarketCharts } from "@/hooks/useMarketCharts";
import type { ZcashNu7TableData } from "@/types";

import { invalidIndexOf } from "@/utils/zcashNu7Markets";
import { useEffect, useMemo, useState } from "react";

// One line per answer of the picked question
const NU7_KEYS = { line: "market: each answer's price" };

/**
 * One question's outcome prices over time, with a tab strip to switch between the five.
 *
 * A chart per question rather than one chart for the ballot: the outcomes of a single question
 * compete for the same 1 sUSDS and are readable together, while lines from different questions
 * share an axis without sharing a meaning. That is the same reason L2 charts one repository at a
 * time.
 *
 * Unlike L2, though, all five questions are fetched at once. The ballot is five markets, not L2's
 * tens of megabytes of repositories, so switching questions is then free, and `useMarketCharts`
 * seeds the per-market cache entries on the way past. The ballot's totals are the page's stats row.
 */
export default function ZcashNu7Charts({
  markets,
  isLoading,
}: {
  markets: ZcashNu7TableData[];
  isLoading: boolean;
}) {
  const { finished } = useContest();
  const [selected, setSelected] = useState<string | undefined>(markets[0]?.marketId);

  useEffect(() => {
    if (markets.length && !selected) {
      setSelected(markets[0].marketId);
    }
  }, [markets, selected]);

  const segments = useMemo(
    () => markets.map((market) => ({ id: market.marketId, label: market.shortName })),
    [markets],
  );

  const market = markets.find((entry) => entry.marketId === selected);

  const marketIds = useMemo(() => markets.map((entry) => entry.marketId), [markets]);
  const {
    data: charts,
    isLoading: isLoadingCharts,
    error: chartsError,
  } = useMarketCharts(marketIds, finished);
  // `useMarketCharts` keys its record by lowercased id — see `fetchMarketCharts`.
  const chart = selected ? charts?.[selected.toLowerCase()] : undefined;

  /**
   * Invalid is never seeded with liquidity, so its series is empty and it would sit in the legend as
   * a permanent dash. Dropped by token address rather than by label — `invalidIndexOf` is the one
   * place that rule lives, and matching on "Invalid result" would break the moment it is reworded.
   */
  const series = useMemo(() => {
    const drawn = liveSeries(chart, finished);
    if (!drawn) return undefined;
    const invalidToken = market?.wrappedTokens[invalidIndexOf(market.wrappedTokens)]?.toLowerCase();
    if (!invalidToken) return drawn;
    return drawn.filter((entry) => entry.outcomeId.toLowerCase() !== invalidToken);
  }, [chart, market, finished]);

  // The selected question's own figures, inside the tab tray under the tabs, so they read as
  // belonging to whichever tab is active. Every NU7 question is collateralised in sUSDS.
  const volume = chartVolume(chart);
  const liquidity = chartLiquidity(chart);

  return (
    <ContestChart
      data={series}
      isLoading={isLoading || isLoadingCharts}
      error={chartsError}
      onRetry={retryFailedReads}
      title="Outcome prices over time"
      keys={NU7_KEYS}
      // The question itself, which the table's band row states only once per group.
      description={market?.marketName}
      actions={
        segments.length > 0 && (
          <div className="flex flex-col items-end gap-2">
            <div className="inline-flex flex-col rounded-md border border-rule bg-sunken p-0.5">
              <SegmentedControl
                bare
                size="sm"
                segments={segments}
                value={selected ?? segments[0].id}
                onChange={setSelected}
              />
              {(volume || liquidity) && (
                <div className="flex items-center justify-center gap-2 px-2 py-1 text-label text-ink-3">
                  {volume && (
                    <FigureLabel label="Vol" cash={volume.collateral} tokens={volume.tokens} />
                  )}
                  {volume && liquidity && <span className="text-ink-4">·</span>}
                  {liquidity && <FigureLabel label="Liq" cash={liquidity.collateral} />}
                </div>
              )}
            </div>
          </div>
        )
      }
    />
  );
}
