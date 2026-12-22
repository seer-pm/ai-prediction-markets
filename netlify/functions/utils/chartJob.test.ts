import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolHistory } from "./readPoolHistory";

/** The chart job and the endpoint as whole programs, over a store in memory and a pretend index. */

const MARKET = "0x3db6f6e2a412a3bcc5df0706ea6c4adf3403e16a";
const YES = "0x28670a6f334ab5da5fb07515a1739620f2ea301d";
const NO = "0x9000000000000000000000000000000000000001";
const SUSDS = "0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0";
const POOL = "0x5218c22115eb645d60f64099f36de253f4664aee";
const RAW = `market_chart_hour_data_${MARKET}_10_deep_pm`;
const LINE = `market_chart_series_${MARKET}_10_deep_pm`;
const HOUR = 1797739200;
const AT = 1797739827;

type Value = Record<string, unknown>;
const world = vi.hoisted(() => ({
  store: new Map<string, Record<string, unknown>>(),
  read: (() => Promise.reject(new Error("not set"))) as unknown as (
    ids: string[],
    since: number,
  ) => Promise<{ pools: unknown[]; behind: string[] }>,
  since: [] as number[],
}));

vi.mock("@supabase/supabase-js", () => {
  const query = (table: string) => {
    let rows = table === "key_value" ? [...world.store].map(([key, value]) => ({ key, value })) : [];
    let columns = "value";
    const pick = (row: { key: string; value: Record<string, unknown> }) =>
      columns.includes("->")
        ? Object.fromEntries(columns.split(",").map((c) => c.split("->")[1]).map((name) => [name, row.value[name]]))
        : row;
    const one = () => Promise.resolve({ data: rows[0] ? pick(rows[0]) : null, error: null });
    const q = {
      select: (c: string) => ((columns = c), q),
      eq: (_: string, key: string) => ((rows = rows.filter((r) => r.key === key)), q),
      in: (_: string, keys: string[]) => ((rows = rows.filter((r) => keys.includes(r.key))), q),
      like: (_: string, like: string) => ((rows = rows.filter((r) => r.key.startsWith(like.split("%")[0]))), q),
      ilike: () => q,
      single: one,
      maybeSingle: one,
      then: (done: (r: unknown) => unknown) => Promise.resolve({ data: rows.map(pick), error: null }).then(done),
      upsert: (given: { key: string; value: Record<string, unknown> } | { key: string; value: Record<string, unknown> }[]) => {
        // As the hosted store does: a copy, without anything undefined
        for (const row of [given].flat()) world.store.set(row.key, JSON.parse(JSON.stringify(row.value)));
        return Promise.resolve({ error: null });
      },
    };
    return q;
  };
  return { createClient: () => ({ from: query }) };
});
vi.mock("./zcashOnChain", () => ({
  fetchZcashMarketsOnChain: async () => [],
  fetchZcashQ4MarketsOnChain: async () => [
    { id: MARKET, wrappedTokens: [YES, NO], outcomes: ["Yes", "Invalid"], collateralToken: SUSDS },
  ],
}));
vi.mock("./zcashNu7OnChain", () => ({ fetchZcashNu7MarketsOnChain: async () => [] }));
vi.mock("./originalityR3OnChain", () => ({
  fetchOriginalityR3MarketsOnChain: async () => [],
  fetchOriginalityR3V3MarketsOnChain: async () => [],
}));
vi.mock("./getPoolIds", () => ({ getPoolIds: async () => [] }));
vi.mock("./poolVolumes", async (actual) => ({
  ...(await actual<typeof import("./poolVolumes")>()),
  getPoolVolumes: async () => ({
    byPair: new Map([
      [`${YES}_${SUSDS}`, { token0: YES, token1: SUSDS, token0Name: "YES", token1Name: "Savings USDS", totalVolume0: 60, totalVolume1: 41, totalLocked0: 73, totalLocked1: 116, txCount: 20 }],
    ]),
    realPoolIds: [POOL],
    drainedPoolIds: [],
    txCounts: new Map([[POOL, 20]]),
  }),
}));
vi.mock("./readPoolHistory", () => ({
  readPoolHistory: (ids: string[], since: number) => {
    world.since.push(since);
    return world.read(ids, since);
  },
}));

const { default: job } = await import("../get-charts-background");
const { default: endpoint } = await import("../get-market-charts");

const pool = { id: POOL, liquidity: "199", token0: { id: YES, name: "YES" }, token1: { id: SUSDS, name: "Savings USDS" } };
const candle = (hour: number, price: string) => ({
  periodStartUnix: hour,
  token0Price: `${1 / Number(price)}`,
  token1Price: price,
  sqrtPrice: "1",
  liquidity: "199",
  pool,
});
const history = (part: Partial<PoolHistory>): PoolHistory => ({ ...pool, hours: [], swaps: [], ...part });
/** zecd's two trades of 20 December, at 60.1% and then 52.7% */
const TRADES = [
  { time: AT, logIndex: 82, sqrtPriceX96: "61428282137840832631433937591" },
  { time: AT, logIndex: 102, sqrtPriceX96: "57532800571378172742840105692" },
];
const line = () => world.store.get(LINE)! as Value & { series: { points: [number, number][]; lastPrice: number }[] };
const CURSOR = AT + 600;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  world.since.length = 0;
  world.store.clear();
  world.store.set("deep_pm_pool_ids", { poolIds: [POOL] });
  // As the job stored it before: hourly candles, and the week's trades among them without a liquidity
  const oldTrade: Value = { ...candle(AT, "0.6011") };
  delete oldTrade.liquidity;
  world.store.set(RAW, {
    marketId: MARKET,
    chartData: [{ marketId: MARKET, outcomeName: "Yes", outcomeId: YES, collateral: SUSDS, poolHourDatas: [candle(HOUR - 86400 * 20, "0.75"), candle(HOUR, "0.5273"), oldTrade] }],
  });
  world.store.set(LINE, { marketId: MARKET, series: [{ marketId: MARKET, outcomeName: "Yes", outcomeId: YES, points: [[HOUR, 0.5273], [HOUR + 1800, 0.6011]], lastPrice: 0.6011 }], candlesThrough: CURSOR, totalVolumeMarket: "40 Savings USDS" });
});

const ask = async (search: string) => (await (await endpoint(new Request(`https://x/?ids=${MARKET}${search}`))).json())[MARKET];

describe("the chart job", () => {
  it("adds a run's trades to a row stored the old way and moves the line to them", async () => {
    world.read = async () => ({ pools: [history({ hours: [candle(HOUR, "0.5273") as never], swaps: TRADES })], behind: [] });
    await job();
    const { series, stepsAt, timestamp, candlesThrough, totalVolumeMarket, totalLiquidityMarket } = line();
    expect(world.since).toEqual([CURSOR - 6 * 3600]);
    expect(stepsAt).toBe(timestamp);
    // the older hour has no trades stored: its closing price, at its end
    expect(series[0].points).toEqual([[HOUR - 86400 * 20 + 3600, 0.75], [AT, 0.527317]]);
    expect(series[0].lastPrice).toBe(0.527317);
    expect(candlesThrough).toBeGreaterThan(CURSOR);
    expect([totalVolumeMarket, totalLiquidityMarket]).toEqual(["41 Savings USDS", "116 Savings USDS"]);
  });

  it("ends in an error when the trades cannot be read, keeps the lines, refreshes the figures, and reads the same window next time", async () => {
    const before = JSON.stringify(line().series);
    world.read = () => Promise.reject(new Error("The index could not be read: HTTP 502"));
    await expect(job()).rejects.toThrow("The charts were not updated");
    expect(line().totalVolumeMarket).toBe("41 Savings USDS");
    expect(JSON.stringify(line().series)).toBe(before);
    expect(line().candlesThrough).toBe(CURSOR);
    world.read = async () => ({ pools: [history({ swaps: TRADES })], behind: [] });
    await job();
    expect(world.since).toEqual([CURSOR - 6 * 3600, CURSOR - 6 * 3600]);
    expect(line().series[0].lastPrice).toBe(0.527317);
  });

  it("stores what an indexer that is behind had, and reads the same window next time", async () => {
    world.read = async () => ({ pools: [history({ swaps: TRADES.slice(0, 1) })], behind: [POOL] });
    await job();
    expect(line().series[0].lastPrice).toBeCloseTo(0.601143, 6);
    expect(line().candlesThrough).toBe(CURSOR);
  });
});

describe("a market whose pools the index left out", () => {
  it("keeps its figures and is not marked as covered, so the next run reads the same window", async () => {
    const hourAgo = Math.floor(Date.now() / 1000) - 3600;
    world.store.set(LINE, { ...line(), poolTxCount: 21, candlesThrough: hourAgo });
    world.read = async () => ({ pools: [], behind: [] });
    await job();
    expect(line().candlesThrough).toBe(hourAgo);
    expect(line().totalVolumeMarket).toBe("40 Savings USDS");
  });

  it("does not hold the window open for more than a day when it never catches up", async () => {
    const twoDaysAgo = Math.floor(Date.now() / 1000) - 2 * 86400;
    world.store.set(LINE, { ...line(), poolTxCount: 21, candlesThrough: twoDaysAgo });
    world.read = async () => ({ pools: [], behind: [] });
    await job();
    expect(line().candlesThrough).toBeGreaterThan(twoDaysAgo + 86400);
  });
});

describe("a row whose history is not complete is read again from the start", () => {
  const TRADE = { ...TRADES[0], time: AT - 86400 * 3 };
  const both = async () => ({ pools: [history({ swaps: [TRADE, ...TRADES] })], behind: [] });
  const stored = () => (world.store.get(RAW) as { chartData: { trades?: unknown[] }[] }).chartData[0].trades ?? [];
  const runs = async (n: number) => {
    for (let i = 0; i < n; i++) await job();
  };

  it("when an older copy was put back while the job ran", async () => {
    world.read = async () => {
      world.store.set(LINE, { ...line(), candlesThrough: CURSOR - 86400 * 4 });
      return { pools: [history({ swaps: TRADES })], behind: [] };
    };
    await job();
    expect(line().partialHistory).toBe(true);
    world.read = both;
    await runs(2);
    expect(world.since[1]).toBe(0);
    expect(world.since[2]).toBeGreaterThan(0);
    expect(stored()).toHaveLength(3);
    expect(line().partialHistory).toBe(false);
  });

  it("when the first full read of a new market came from an indexer that is behind", async () => {
    // Another market's cursor makes the first run an incremental one
    world.store.set("market_chart_series_0xother_10_deep_pm", { candlesThrough: CURSOR });
    world.store.delete(RAW);
    world.store.delete(LINE);
    world.read = async () => ({ pools: [history({ swaps: TRADES })], behind: [] });
    await job();
    world.read = async () => ({ pools: [history({ swaps: TRADES })], behind: [POOL] });
    await job();
    expect(line().partialHistory).toBe(true);
    world.read = both;
    await runs(2);
    expect(world.since.slice(1, 3)).toEqual([0, 0]);
    expect(world.since[3]).toBeGreaterThan(0);
    expect(stored()).toHaveLength(3);
  });

  it("when the version before this one ran in between and dropped the trades", async () => {
    world.read = both;
    await job();
    const raw = world.store.get(RAW) as { chartData: Record<string, unknown>[] };
    // As that version writes: its own outcomes and sloped points, everything else copied along
    for (const outcome of raw.chartData) delete outcome.trades;
    world.store.set(LINE, { ...line(), series: [{ ...line().series[0], points: [[HOUR, 0.5]] }], timestamp: Date.now() + 1 });
    expect((await ask("")).series[0].points).toEqual([[HOUR, 0.5]]);
    await runs(1);
    expect(world.since[1]).toBe(0);
    expect(stored()).toHaveLength(3);
    expect(line().stepsAt).toBe(line().timestamp);
  });
});

describe("the chart endpoint, over rows stored either way", () => {
  it("gives a row stored the old way as it is, to old pages and new ones", async () => {
    const old = [[HOUR, 0.5273], [HOUR + 1800, 0.6011]];
    expect((await ask("")).series[0].points).toEqual(old);
    expect((await ask("&v=2")).series[0].points).toEqual(old);
  });

  it("gives trades to a page that draws steps, and holds each price for one that does not", async () => {
    world.read = async () => ({ pools: [history({ swaps: TRADES })], behind: [] });
    await job();
    const start = HOUR - 86400 * 20 + 3600;
    expect((await ask("&v=2")).series[0].points).toEqual([[start, 0.75], [AT, 0.527317]]);
    expect((await ask("")).series[0].points).toEqual([[start, 0.75], [AT - 1, 0.75], [AT, 0.527317]]);
  });
});
