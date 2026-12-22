import type { ChartWithMarketData } from "@/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildChartSeries } from "./buildChartSeries";
import { getChartData } from "./getChartData";
import { mergeCandles } from "./mergeCandles";
import { byChainOrder } from "./tradeOrder";

/**
 * "zecd" in Zcash Grants Round 2, 20 December 2026 04:10:27 UTC: one transaction traded twice in the
 * market's YES pool, at log 82 (to 60.1%) and then at log 102 (to 52.7%). These are the index's own
 * answers, in the order it gave them.
 */
const YES = "0x28670a6f334ab5da5fb07515a1739620f2ea301d";
const SUSDS = "0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0";
const POOL = {
  id: "0x5218c22115eb645d60f64099f36de253f4664aee",
  liquidity: "199562980035434661863",
  token0: { id: YES, name: "YES" },
  token1: { id: SUSDS, name: "Savings USDS" },
};
const TX = "0x182664d41a75b73e5165202abb94b3cb2da4279744d5a715853e72167c906591";
const AT = 1797739827;
const SECOND = { id: `${TX}-102`, timestamp: `${AT}`, logIndex: "102", tick: "-6400", amount0: "17.4", amount1: "-9.8", pool: POOL };
const FIRST = { id: `${TX}-82`, timestamp: `${AT}`, logIndex: "82", tick: "-5090", amount0: "30.0", amount1: "-20.4", pool: POOL };
const HOUR = {
  id: `${POOL.id}-499372`,
  periodStartUnix: 1797739200,
  sqrtPrice: "57532800571378172742840105692",
  token0Price: "1.896392099657362170242379593783174",
  token1Price: "0.5273171092521840762299264840348757",
  liquidity: "199562980035434661863",
  pool: POOL,
};

const answer = (data: object) => new Response(JSON.stringify({ data }), { status: 200 });
const stubIndex = () =>
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) =>
    String(init.body).includes("poolHourDatas") ? answer({ poolHourDatas: [HOUR] }) : answer({ swaps: [SECOND, FIRST] }),
  );
afterEach(() => vi.unstubAllGlobals());

const chartOf = (poolHourDatas: ChartWithMarketData[number]["poolHourDatas"]) =>
  buildChartSeries([
    { poolHourDatas, marketId: "0x3db6f6e2a412a3bcc5df0706ea6c4adf3403e16a", outcomeName: "Yes", outcomeId: YES, collateral: SUSDS },
  ])[0];

describe("two trades in one second", () => {
  it("leaves the later trade's price on the chart (zecd: 52.7%, not 60.1%)", async () => {
    stubIndex();
    const { chartData } = await getChartData([POOL.id], AT - 6 * 3600);
    const chart = chartOf(mergeCandles([], chartData, AT + 900));
    expect(chart.lastPrice).toBeCloseTo(0.5273, 3);
    expect(chart.points[chart.points.length - 1][1]).toBeCloseTo(0.5273, 3);
  });

  it("puts a stored wrong price right when the trades are read again", async () => {
    stubIndex();
    // What the job stored on 20 December: the first trade as that second's price
    const { chartData } = await getChartData([POOL.id], AT - 6 * 3600);
    const wrong = chartData
      .filter((row) => row.periodStartUnix === AT)
      .map((row) => ({ ...row, token0Price: "1.66", token1Price: "0.6011" }))
      .slice(0, 1);
    expect(chartOf(wrong).lastPrice).toBeCloseTo(0.6011, 4);
    expect(chartOf(mergeCandles(wrong, chartData, AT + 900)).lastPrice).toBeCloseTo(0.5273, 3);
  });

  it("orders by time first, then by log index as a number", () => {
    const rows = [
      { timestamp: "20", logIndex: "5" },
      { timestamp: "10", logIndex: "102" },
      { timestamp: "10", logIndex: "82" },
      { timestamp: "10", logIndex: "9" },
    ];
    expect(rows.sort(byChainOrder).map((r) => `${r.timestamp}/${r.logIndex}`)).toEqual(["10/9", "10/82", "10/102", "20/5"]);
  });
});
