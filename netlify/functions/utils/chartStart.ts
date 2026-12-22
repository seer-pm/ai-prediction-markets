import { ChartSeries } from "@/types";
import { ORIGINALITY_R3_V3_MARKET_IDS } from "@/utils/originalityR3V3Markets";
import { ZCASH_MARKET_IDS } from "@/utils/zcashMarkets";

/**
 * Where a market's chart begins, for markets whose stored history starts earlier than the chart
 * should.
 *
 * The corrected Round 3 pools were seeded at one set of prices and then re-seeded at another, so
 * their candles open with a flat stretch at prices nobody traded at, followed by a jump. Deleting
 * the stored rows would not remove it: the chart job rebuilds a market with no blob from the pools'
 * full history, and the pools are the same pools. So the history is kept as it is and cut here, on
 * the way out — which also makes the cut one constant to move, or to remove.
 *
 * Unix seconds. `undefined` cuts nothing.
 *
 * 2026-10-01 13:12 UTC: the minute after the re-seed's last transaction (13:11:45). It was 13:00 while
 * the chart was made of hourly closing prices; now that every trade is drawn at its own time, the
 * re-seed's own swaps between 13:00 and 13:12 would show as trading. The first real trade came at 13:49.
 */
export const ORIGINALITY_R3_V3_CHART_START: number | undefined = 1790860320;

/**
 * The same for Zcash Grants Round 1: on 24 August 2026 the liquidity's own swaps set 72 of its 74 prices
 * between 12:49 and 13:31:57 UTC, 22 points on average, and the chart showed that as trading. Cut at 13:32.
 */
export const ZCASH_CHART_START: number | undefined = 1787578320;

const CHART_START_BY_MARKET = new Map<string, number>(
  (
    [
      [ORIGINALITY_R3_V3_MARKET_IDS, ORIGINALITY_R3_V3_CHART_START],
      [ZCASH_MARKET_IDS, ZCASH_CHART_START],
    ] as const
  ).flatMap(([ids, start]) =>
    start === undefined ? [] : ids.map((id): [string, number] => [id.toLowerCase(), start]),
  ),
);

export function getChartStart(marketId: string): number | undefined {
  return CHART_START_BY_MARKET.get(marketId.toLowerCase());
}

/**
 * A series with everything before `start` removed.
 *
 * The line still has to begin *at* `start`, not at whenever the next trade happened to land, so the
 * price in effect at the cut — the last point at or before it — is carried in as the first point.
 * A series whose points all lie after the cut is returned as it is; one with no points stays empty.
 */
export function trimSeriesToStart(series: ChartSeries, start: number | undefined): ChartSeries {
  if (start === undefined) return series;

  const firstKept = series.points.findIndex(([time]) => time >= start);
  // Every point is before the cut: the price has not moved since, so the line is that price from
  // the cut onwards. The client carries a funded market's last point forward to now.
  const kept = firstKept === -1 ? [] : series.points.slice(firstKept);
  const before = firstKept === -1 ? series.points[series.points.length - 1] : series.points[firstKept - 1];

  if (!before || kept[0]?.[0] === start) return { ...series, points: kept };
  return { ...series, points: [[start, before[1]], ...kept] };
}
