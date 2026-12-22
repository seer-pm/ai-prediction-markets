import type { ChartWithMarketData, PoolHourData } from "@/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildChartSeries, forSlopedLines } from "./buildChartSeries";
import { chartOf, indexByPair, mergeHistory } from "./chartHistory";
import { readPoolHistory } from "./readPoolHistory";

/**
 * "zecd" in Zcash Grants Round 2, 20 December 2026 04:10:27 UTC: one transaction traded twice in the
 * market's YES pool, at log 82 (to 60.1%) and then at log 102 (to 52.7%). The index's own rows.
 */
const YES = "0x28670a6f334ab5da5fb07515a1739620f2ea301d";
const SUSDS = "0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0";
const POOL = "0x5218c22115eb645d60f64099f36de253f4664aee";
const TX = "0x182664d41a75b73e5165202abb94b3cb2da4279744d5a715853e72167c906591";
const AT = 1797739827;
const LATER = { id: `${TX}-102`, timestamp: `${AT}`, logIndex: "102", sqrtPriceX96: "57532800571378172742840105692" };
const EARLIER = { id: `${TX}-82`, timestamp: `${AT}`, logIndex: "82", sqrtPriceX96: "61428282137840832631433937591" };
const HOUR = {
  id: `${POOL}-499372`,
  periodStartUnix: 1797739200,
  sqrtPrice: "57532800571378172742840105692",
  token0Price: "1.896392099657362170242379593783174",
  token1Price: "0.5273171092521840762299264840348757",
  liquidity: "199562980035434661863",
};
type Swap = typeof LATER;

/** An index holding these swaps, answering like the real one: sorted by time, then by id as TEXT, 1,000 at most */
function stubIndex(swaps: Swap[], { hours = [HOUR], txCount = () => "20", fail = () => false }: { hours?: (typeof HOUR)[]; txCount?: () => string; fail?: () => boolean } = {}) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body)) as { query: string };
    asked.push(query);
    if (fail()) return new Response(JSON.stringify({ errors: [{ message: "indexing error" }] }), { status: 200 });
    const from = /timestamp_(gte|gt):(\d+)/.exec(query);
    const list = swaps
      .filter((s) => !from || (from[1] === "gt" ? Number(s.timestamp) > Number(from[2]) : Number(s.timestamp) >= Number(from[2])))
      .sort((a, b) => Number(a.timestamp) - Number(b.timestamp) || (a.id < b.id ? -1 : 1))
      .slice(0, 1000);
    const pool = { id: POOL, txCount: txCount(), liquidity: "1", token0: { id: YES, name: "YES" }, token1: { id: SUSDS, name: "Savings USDS" }, swaps: list, poolHourData: hours };
    return new Response(JSON.stringify({ data: { pools: [pool] } }), { status: 200 });
  });
  return asked;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const market = { marketId: "0x3db6f6e2a412a3bcc5df0706ea6c4adf3403e16a", tokens: [YES], outcomes: ["Yes"], collateral: SUSDS } as const;
const read = async (since = 0, txCounts?: Map<string, number>) => {
  const { pools, behind } = await readPoolHistory([POOL], since, txCounts);
  return { behind, chart: chartOf(indexByPair(pools), { ...market, tokens: [...market.tokens], outcomes: [...market.outcomes] }) };
};

/** The waits between tries, passed at once */
async function hurried<T>(work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  const done = Promise.allSettled([work()]);
  await vi.advanceTimersByTimeAsync(120_000);
  const [result] = await done;
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

describe("reading the trades", () => {
  it("leaves the later of two trades in one second on the chart (zecd: 52.7%, not 60.1%)", async () => {
    stubIndex([LATER, EARLIER]);
    const { chart } = await read(AT - 6 * 3600);
    expect(chart[0].trades?.map(([, log]) => log)).toEqual([82, 102]);
    const [line] = buildChartSeries(chart, AT + 900);
    expect(line.lastPrice).toBeCloseTo(0.527317, 6);
    expect(line.points).toEqual([[AT, line.lastPrice]]);
  });

  it("reads every trade past the first 1,000, and past a page that ends inside a second", async () => {
    // Ids run against time: paging by id while sorted by time skips most of these
    const many = Array.from({ length: 2500 }, (_, i) => ({ ...LATER, id: `0x${(9999 - i).toString(16).padStart(64, "0")}-${i % 7}`, timestamp: `${AT + 2 * Math.floor(i / 3)}`, logIndex: `${i % 3}` }));
    stubIndex(many);
    const { chart } = await read();
    expect(chart[0].trades).toHaveLength(2500);
  });

  it("fails when the index cannot be read, instead of answering with no trades", async () => {
    stubIndex([LATER], { fail: () => true });
    await expect(hurried(() => readPoolHistory([POOL]))).rejects.toThrow("The index could not be read: indexing error");
  });

  it("fails when the index leaves a pool out", async () => {
    stubIndex([LATER]);
    await expect(hurried(() => readPoolHistory([POOL, "0x00000000000000000000000000000000000000aa"]))).rejects.toThrow("left out 1 of 2 pools");
  });

  it("does not end a long list early when its second page comes from an indexer that is behind", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({ ...LATER, id: `${TX}-${i}`, timestamp: `${AT + i}` }));
    const old = many.slice(0, 1100);
    let reads = 0;
    const swaps = [...many];
    stubIndex(swaps, {
      txCount: () => {
        // The second read is answered by the one that is behind
        const behind = ++reads === 2;
        swaps.splice(0, swaps.length, ...(reads === 1 ? old : many));
        return behind ? "18" : "20";
      },
    });
    const chart = await hurried(async () => (await read()).chart);
    expect(chart[0].trades).toHaveLength(1500);
  });

  it("asks again when an indexer has seen less than another, and names the pool if none is better", async () => {
    let reads = 0;
    const asked = stubIndex([LATER], { txCount: () => (++reads < 3 ? "18" : "20") });
    expect((await hurried(() => read(0, new Map([[POOL, 20]])))).behind).toEqual([]);
    expect(asked).toHaveLength(3);
    stubIndex([LATER], { txCount: () => "18" });
    expect((await hurried(() => read(0, new Map([[POOL, 20]])))).behind).toEqual([POOL]);
  });
});

const H = 1790000000 - (1790000000 % 3600);
const candle = (hour: number, price: number, liquidity = "1000"): PoolHourData => ({
  periodStartUnix: H + hour * 3600,
  token0Price: `${1 / price}`,
  token1Price: `${price}`,
  sqrtPrice: "1",
  liquidity,
  pool: { id: POOL, liquidity: "1", token0: { id: YES, name: "YES" }, token1: { id: SUSDS, name: "sUSDS" } },
});
const chart = (part: Pick<ChartWithMarketData[number], "poolHourDatas" | "trades">): ChartWithMarketData => [
  { ...part, marketId: market.marketId, outcomeName: "Yes", outcomeId: YES, collateral: SUSDS },
];

describe("the line", () => {
  it("puts each trade at its own time, not its hour's closing price at the hour's start", () => {
    // Zcash NU7, 13 September: really one rise at 13:31, drawn as 34.8, 51.7, 33.8, 51.7
    const [line] = buildChartSeries(
      chart({ poolHourDatas: [candle(0, 0.348), candle(1, 0.517)], trades: [[H + 60, 1, 0.348], [H + 3600 + 1860, 4, 0.517]] }),
      H + 9000,
    );
    expect(line.points).toEqual([[H + 60, 0.348], [H + 3600 + 1860, 0.517]]);
  });

  it("leaves out the candle of an hour with trades, even one stored before its last trade", () => {
    const [line] = buildChartSeries(chart({ poolHourDatas: [candle(0, 0.44)], trades: [[H + 60, 1, 0.4], [H + 1800, 2, 0.5]] }), H + 9000);
    expect(line.points).toEqual([[H + 60, 0.4], [H + 1800, 0.5]]);
  });

  it("falls back on a candle only where its hour has no trades, at the hour's end", () => {
    const [line] = buildChartSeries(chart({ poolHourDatas: [candle(0, 0.5), candle(3, 0.6)], trades: [[H + 7200 + 5, 1, 0.55]] }), H + 30000);
    expect(line.points).toEqual([[H + 3600, 0.5], [H + 7205, 0.55], [H + 4 * 3600, 0.6]]);
  });

  it("does not place a candle of an hour that is still running in the future", () => {
    const [line] = buildChartSeries(chart({ poolHourDatas: [candle(0, 0.5)] }), H + 600);
    expect(line.points).toEqual([[H + 600, 0.5]]);
  });

  it("lets a trade on the hour's first second count over the hour before it", () => {
    const [line] = buildChartSeries(chart({ poolHourDatas: [candle(0, 0.5)], trades: [[H + 3600, 1, 0.7]] }), H + 9000);
    expect(line.points).toEqual([[H + 3600, 0.7]]);
  });

  it("says when the pools were emptied, by their hourly liquidity and not the dust left in them", () => {
    const [ended] = buildChartSeries(chart({ poolHourDatas: [candle(0, 0.5), candle(5, 0.6), candle(9, 0.6, "3")] }), H + 90000);
    expect(ended.drainedAt).toBe(H + 9 * 3600);
    const [running] = buildChartSeries(chart({ poolHourDatas: [candle(0, 0.5), candle(5, 0.6, "0"), candle(9, 0.6)] }), H + 90000);
    expect(running.drainedAt).toBeNull();
  });

  it("holds each price up to the next one for a page that joins the points with straight lines", () => {
    const line = { marketId: market.marketId, outcomeName: "Yes", outcomeId: YES, lastPrice: 0.7, drainedAt: 900 } as const;
    expect(forSlopedLines({ ...line, points: [[100, 0.5], [101, 0.6], [500, 0.7]] }).points).toEqual([[100, 0.5], [101, 0.6], [499, 0.6], [500, 0.7], [900, 0.7]]);
  });
});

describe("adding a run to what is stored", () => {
  it("keeps every trade, however old, and each one once", () => {
    const stored = { poolHourDatas: [candle(0, 0.5)], trades: [[H + 10, 1, 0.5], [H + 20, 2, 0.6]] as [number, number, number][] };
    const fresh = { poolHourDatas: [candle(0, 0.6), candle(900, 0.9)], trades: [[H + 20, 2, 0.6], [H + 900 * 3600, 3, 0.9]] as [number, number, number][] };
    const merged = mergeHistory(stored, fresh, SUSDS);
    expect(merged.trades).toEqual([[H + 10, 1, 0.5], [H + 20, 2, 0.6], [H + 900 * 3600, 3, 0.9]]);
    expect(merged.poolHourDatas.map((c) => c.token1Price)).toEqual(["0.6", "0.9"]);
  });

  it("takes over the trades of a row stored the old way, and replaces them once they are read again", () => {
    const swapRow: Partial<PoolHourData> = { ...candle(0, 0.6011), periodStartUnix: AT };
    delete swapRow.liquidity;
    const old = { poolHourDatas: [candle(0, 0.5), swapRow as PoolHourData] };
    const first = mergeHistory(old, { poolHourDatas: [], trades: [] }, SUSDS);
    expect(first.poolHourDatas).toHaveLength(1);
    expect(first.trades).toEqual([[AT, -1, 0.6011]]);
    const again = mergeHistory(first, { poolHourDatas: [], trades: [[AT, 82, 0.6011], [AT, 102, 0.5273]] }, SUSDS);
    expect(again.trades).toEqual([[AT, 82, 0.6011], [AT, 102, 0.5273]]);
    expect(buildChartSeries(chart(again), AT + 10)[0].lastPrice).toBe(0.5273);
  });
});
