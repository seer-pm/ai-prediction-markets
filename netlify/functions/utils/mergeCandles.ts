import type { PoolHourData } from "@/types";

/** A candle is identified by its pool and the hour it covers; the same pair from two runs is one candle. */
const candleKey = (candle: PoolHourData) => `${candle.pool.id.toLowerCase()}-${candle.periodStartUnix}`;

/**
 * How long a sub-hour price point is worth keeping.
 *
 * `getChartData` returns two kinds of row. Real `poolHourDatas` start on the hour and are the chart's
 * substance. The rest are synthesised from individual swaps and carry the swap's own second-resolution
 * timestamp — they exist to show movement inside an hour that has not closed yet.
 *
 * They never used to accumulate, because a full walk's swap pagination cursors by `id` while ordering
 * by `timestamp` and so returns almost nothing at this size — the full walk measures zero sub-hour
 * rows against 11,368 real ones. An incremental window is small enough that the same query returns
 * them all, which is a genuine improvement to a live chart and a genuine problem for a blob that is
 * now an accumulator: kept forever, they would grow it without bound for detail that
 * `buildChartSeries` resamples away at 30-minute resolution anyway.
 *
 * So they age out while the hourly candles never do. A week keeps every chart's live end dense and
 * leaves its history exactly as complete as it was before.
 */
export const SUB_HOUR_RETENTION_SECONDS = 7 * 24 * 60 * 60;

/** Real hourly candles start on the hour; anything else was synthesised from a single swap. */
const isHourly = (candle: PoolHourData) => candle.periodStartUnix % 3600 === 0;

/**
 * Prior candles plus this run's, deduped, aged, and back in time order.
 *
 * The fresh copy wins on a collision: the last hour of a window is usually still open when it is
 * read, so the next run sees the same bucket with more trades in it. Among fresh rows of one second
 * the last one wins, which is why they must arrive in chain order (see `byChainOrder`).
 *
 * @param through Unix seconds this run's walk covered up to; 0 keeps every sub-hour row.
 */
export const mergeCandles = (prior: PoolHourData[], fresh: PoolHourData[], through: number) => {
  const floor = through > 0 ? through - SUB_HOUR_RETENTION_SECONDS : 0;
  const keep = (candle: PoolHourData) => isHourly(candle) || candle.periodStartUnix >= floor;

  const byKey = new Map<string, PoolHourData>();
  for (const candle of prior) if (keep(candle)) byKey.set(candleKey(candle), candle);
  for (const candle of fresh) if (keep(candle)) byKey.set(candleKey(candle), candle);
  return [...byKey.values()].sort((a, b) => a.periodStartUnix - b.periodStartUnix);
};
