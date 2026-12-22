import type { ChartSeries, ChartTrade, ChartWithMarketData, PoolHourData } from "@/types";
import { isTwoStringsEqual } from "@/utils/common";
import { Address, formatUnits } from "viem";

/**
 * Turns what the chart job stores of a market into the exact point lists the browser draws.
 *
 * A point is a price and the second it began: every trade that moved the price, at its own time. The
 * price holds until the next point, so the line is drawn as steps. It used to be the hour's closing
 * price put at the start of the hour, which drew moves up to an hour before they happened.
 */

/**
 * Supabase key for a market's precomputed series.
 *
 * Lowercased deliberately. Market ids reach the writers from two places — Supabase rows (lowercase)
 * and `fetchZcashMarketsOnChain` via viem (checksummed) — so a key built from the id verbatim is
 * only findable by a caller that happens to guess the same casing. The Zcash charts silently
 * returned nothing until this was pinned down. The raw `market_chart_hour_data_*` keys keep their
 * historical casing; nothing reads them by key except the rebuild, which enumerates.
 */
export const getMarketChartSeriesKey = (marketId: string, chainId: number) =>
  `market_chart_series_${marketId.toLowerCase()}_${chainId}_deep_pm`;

const HOUR = 3600;

/**
 * The chart renders prices at `precision: 4`, so digits past the sixth decimal are carried across
 * the wire and then thrown away.
 */
const PRICE_DECIMALS = 6;
const roundPrice = (price: number) => Math.round(price * 10 ** PRICE_DECIMALS) / 10 ** PRICE_DECIMALS;

/** A pool that holds less than this share of the most it ever held has been emptied: what is left is dust */
const EMPTIED_BELOW = 0.01;

function calculateTokenPricesFromSqrtPrice(sqrtPrice: string) {
  const s = BigInt(sqrtPrice);

  const token0Price = (2n ** 192n * 10n ** 18n) / (s * s);
  const token1Price = (s * s * 10n ** 18n) / 2n ** 192n;

  return { token0Price, token1Price };
}

export function resolveOutcomePrice(d: PoolHourData, collateral: Address): number | null {
  let token0Price = d.token0Price;
  let token1Price = d.token1Price;

  if (token0Price === "0" && token1Price === "0" && d.sqrtPrice && d.sqrtPrice !== "0") {
    const prices = calculateTokenPricesFromSqrtPrice(d.sqrtPrice);

    token0Price = formatUnits(prices.token0Price, 18);
    token1Price = formatUnits(prices.token1Price, 18);
  }

  const token0IsCollateral = isTwoStringsEqual(d.pool.token0.id, collateral);

  const price = token0IsCollateral ? Number(token0Price) : Number(token1Price);

  if (!isFinite(price) || price <= 0) return null;
  return price;
}

/**
 * Every price an outcome had, with the second it began.
 *
 * An hour with trades in it is told by those trades. Only an hour without any falls back on its
 * candle, whose closing price is known to hold at the hour's END: a pool that was opened and not yet
 * traded, and history stored before single trades were kept.
 */
function pricesOverTime(outcome: ChartWithMarketData[number], through: number): [number, number][] {
  const trades: ChartTrade[] = outcome.trades ?? [];
  const tradedHours = new Set(trades.map(([time]) => Math.floor(time / HOUR)));
  const prices: [number, number][] = [];
  for (const candle of outcome.poolHourDatas) {
    if (tradedHours.has(Math.floor(candle.periodStartUnix / HOUR))) continue;
    const price = resolveOutcomePrice(candle, outcome.collateral);
    if (price != null) prices.push([Math.min(candle.periodStartUnix + HOUR, through), price]);
  }
  // After the candles, and the sort is stable: at the same second a trade counts, not the hour before
  // it, and trades of one second stay in their order on the chain
  for (const [time, , price] of trades) prices.push([time, price]);
  return prices.filter(([, price]) => isFinite(price) && price > 0).sort((a, b) => a[0] - b[0]);
}

/**
 * When an outcome's pools were emptied, if they were: the start of the hour in which the money left
 * for good. Read from the candles, which say how much each hour closed with, because the amounts in
 * the pools now never reach zero (a finished contest keeps 0.006 to 12 units of dust).
 */
function getDrainedAt(outcome: ChartWithMarketData[number]): number | null | undefined {
  const byPool = new Map<string, PoolHourData[]>();
  for (const candle of outcome.poolHourDatas) {
    const id = candle.pool.id.toLowerCase();
    const candles = byPool.get(id);
    if (candles) candles.push(candle);
    else byPool.set(id, [candle]);
  }
  let drainedAt: number | undefined;
  for (const candles of byPool.values()) {
    const most = Math.max(...candles.map((c) => Number(c.liquidity) || 0));
    if (most <= 0) continue;
    let last = candles.length - 1;
    while (last > 0 && !(Number(candles[last].liquidity) > most * EMPTIED_BELOW)) last--;
    if (last === candles.length - 1) return null; // one funded pool keeps the line alive
    drainedAt = Math.max(drainedAt ?? 0, candles[last + 1].periodStartUnix);
  }
  return drainedAt;
}

/** @param through Unix seconds the stored history was read up to: no price is placed after it */
/** True for a row whose points are trades, to be drawn as steps, and not hourly prices to be joined */
export const areTradePoints = (row: { stepsAt?: unknown; timestamp?: unknown }) =>
  row.stepsAt != null && row.stepsAt === row.timestamp;

export function buildChartSeries(chart: ChartWithMarketData, through = Math.floor(Date.now() / 1000)): ChartSeries[] {
  return chart.map((outcome) => {
    const points: [number, number][] = [];
    for (const [time, exact] of pricesOverTime(outcome, through)) {
      const price = roundPrice(exact);
      // Of several trades in one second the last is the price it left
      if (points[points.length - 1]?.[0] === time) points.pop();
      if (points[points.length - 1]?.[1] !== price) points.push([time, price]);
    }
    const drainedAt = getDrainedAt(outcome);
    return {
      marketId: outcome.marketId,
      outcomeName: outcome.outcomeName,
      outcomeId: outcome.outcomeId,
      points,
      lastPrice: points.length ? points[points.length - 1][1] : null,
      ...(drainedAt === undefined ? {} : { drainedAt }),
    };
  });
}

/**
 * The same series for a page that joins its points with straight lines: one opened before the charts
 * were drawn as steps, still asking every 15 minutes. Each price is given again just before the next.
 */
export function forSlopedLines(series: ChartSeries): ChartSeries {
  const points: [number, number][] = [];
  for (const point of series.points) {
    const previous = points[points.length - 1];
    if (previous && previous[0] < point[0] - 1) points.push([point[0] - 1, previous[1]]);
    points.push(point);
  }
  const last = points[points.length - 1];
  if (last && series.drainedAt != null && series.drainedAt > last[0]) points.push([series.drainedAt, last[1]]);
  return { ...series, points };
}
