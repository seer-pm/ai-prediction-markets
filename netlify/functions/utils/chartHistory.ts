import type { ChartTrade, ChartWithMarketData, PoolHourData } from "@/types";
import { isTwoStringsEqual } from "@/utils/common";
import type { Address } from "viem";
import { resolveOutcomePrice } from "./buildChartSeries";
import { poolPairKey } from "./poolVolumes";
import type { PoolHistory, PoolSwap } from "./readPoolHistory";

/**
 * What the chart job keeps of each market, and how a run's window is added to it.
 *
 * Per outcome: its pool's hourly candles, as before, and since December 2026 every single trade
 * (`trades`). A row written before that has no `trades`; it carries the last week's trades among its
 * candles, one a second, with no liquidity of their own. They are taken over as trades here, so a
 * market keeps working from its old row until its history is read again (`npm run rebuild:charts`).
 */

type OutcomeHistory = Pick<ChartWithMarketData[number], "poolHourDatas" | "trades">;

/** The log index of a trade taken over from an old row, which did not store it */
const UNKNOWN_LOG = -1;

/** One outcome's price after a swap, in its collateral */
export function swapPrice(sqrtPriceX96: string, outcomeIsToken0: boolean): number {
  const price = (Number(sqrtPriceX96) / 2 ** 96) ** 2;
  return outcomeIsToken0 ? price : 1 / price;
}

/** Pools by their token pair: what the writers can reconstruct from a market's tokens */
export function indexByPair(pools: PoolHistory[]): Map<string, PoolHistory[]> {
  const byPair = new Map<string, PoolHistory[]>();
  for (const pool of pools) {
    const key = `${pool.token0.id}_${pool.token1.id}`.toLowerCase();
    byPair.set(key, [...(byPair.get(key) ?? []), pool]);
  }
  return byPair;
}

const toTrade = (swap: PoolSwap, outcomeIsToken0: boolean): ChartTrade => [
  swap.time,
  swap.logIndex,
  // Eight digits are far below what a chart shows, and keep the stored rows short
  Number(swapPrice(swap.sqrtPriceX96, outcomeIsToken0).toPrecision(8)),
];

/** A market's outcomes with what was read of their pools */
export function chartOf(
  byPair: Map<string, PoolHistory[]>,
  market: { marketId: string; tokens: Address[]; outcomes: string[]; collateral: Address },
): ChartWithMarketData {
  return market.tokens.map((token, i) => {
    const pools = byPair.get(poolPairKey(token, market.collateral)) ?? [];
    return {
      poolHourDatas: pools.flatMap((pool) => pool.hours),
      trades: pools
        .flatMap((pool) => pool.swaps.map((swap) => toTrade(swap, isTwoStringsEqual(pool.token0.id, token))))
        .sort(byTime),
      outcomeName: market.outcomes[i],
      outcomeId: token,
      collateral: market.collateral,
      marketId: market.marketId,
    };
  });
}

const byTime = (a: ChartTrade, b: ChartTrade) => a[0] - b[0] || a[1] - b[1];
const isOldTrade = (row: PoolHourData) => row.liquidity == null;

/** What is stored plus what this run read, each trade and candle once; what was just read wins */
export function mergeHistory(stored: OutcomeHistory | undefined, fresh: OutcomeHistory, collateral: Address) {
  const hours = new Map<string, PoolHourData>();
  const trades = new Map<string, ChartTrade>();
  const freshSeconds = new Set((fresh.trades ?? []).map(([time]) => time));
  const add = (history: OutcomeHistory) => {
    for (const row of history.poolHourDatas) {
      if (!isOldTrade(row)) {
        hours.set(`${row.pool.id.toLowerCase()}-${row.periodStartUnix}`, row);
        continue;
      }
      const price = resolveOutcomePrice(row, collateral);
      if (price != null) trades.set(`${row.periodStartUnix}:${UNKNOWN_LOG}`, [row.periodStartUnix, UNKNOWN_LOG, price]);
    }
    for (const trade of history.trades ?? []) trades.set(`${trade[0]}:${trade[1]}`, trade);
  };
  if (stored) add(stored);
  add(fresh);
  return {
    poolHourDatas: [...hours.values()].sort((a, b) => a.periodStartUnix - b.periodStartUnix),
    trades: [...trades.values()].filter(([time, log]) => log !== UNKNOWN_LOG || !freshSeconds.has(time)).sort(byTime),
  };
}
