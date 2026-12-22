import type { ChartSeries } from "@/types";
import { queryClient } from "@/config/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveSeries, useMarketCharts, type MarketChart } from "./useMarketCharts";

const line = (points: [number, number][], drainedAt?: number | null): ChartSeries => ({
  marketId: "0x0000000000000000000000000000000000000001",
  outcomeName: "UP",
  outcomeId: "0x0000000000000000000000000000000000000002",
  points,
  lastPrice: points[points.length - 1]?.[1] ?? null,
  ...(drainedAt === undefined ? {} : { drainedAt }),
});
const chart = (series: ChartSeries[], liquidity: string): MarketChart => ({
  series,
  totalVolumeMarket: "10 Savings USDS",
  totalVolumeTokens: "20",
  totalLiquidityMarket: liquidity,
  totalLiquidityTokens: "1",
});
const DUST = "0.00588 Savings USDS";

describe("where a line ends", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_123_000 }));
  afterEach(() => void vi.useRealTimers());

  it("is now while the contest runs", () => {
    const [s] = liveSeries(chart([line([[1000, 0.4]])], "150 Savings USDS"))!;
    expect(s.points).toEqual([[1000, 0.4], [1_800_000_000, 0.4]]);
  });

  it("is when the pools were emptied once it has finished, whatever dust they keep", () => {
    const [s] = liveSeries(chart([line([[1000, 0.4], [2000, 0.5]], 5000)], DUST), true)!;
    expect(s.points).toEqual([[1000, 0.4], [2000, 0.5], [5000, 0.5]]);
  });

  it("leaves out trades against the dust, and their price", () => {
    const [s] = liveSeries(chart([line([[1000, 0.4], [9000, 0.99]], 5000)], DUST), true)!;
    expect(s.points).toEqual([[1000, 0.4], [5000, 0.4]]);
    expect(s.lastPrice).toBe(0.4);
  });

  it("is with the other lines, or now, for a finished contest whose pools still hold money", () => {
    const [funded, emptied] = liveSeries(chart([line([[1000, 0.4]], null), line([[1000, 0.6]], 5000)], "50 Savings USDS"), true)!;
    expect(funded.points).toEqual([[1000, 0.4], [5000, 0.4]]);
    expect(emptied.points).toEqual([[1000, 0.6], [5000, 0.6]]);
    const [alone] = liveSeries(chart([line([[1000, 0.4]], null)], "5000 Savings USDS"), true)!;
    expect(alone.points).toEqual([[1000, 0.4], [1_800_000_000, 0.4]]);
  });

  it("is the last stored point for a finished contest stored the old way", () => {
    const [s] = liveSeries(chart([line([[1000, 0.4], [2000, 0.4]])], DUST), true)!;
    expect(s.points).toEqual([[1000, 0.4], [2000, 0.4]]);
  });
});

describe("a chart that comes back as an old copy", () => {
  const ID = "0x3db6f6e2a412a3bcc5df0706ea6c4adf3403e16a";
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  let asked: string[] = [];
  const serve = (ages: number[]) => {
    asked = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      const age = ages[Math.min(asked.length, ages.length) - 1];
      return new Response(JSON.stringify({ [ID]: chart([line([[1000, asked.length]])], DUST) }), { headers: { age: `${age}` } });
    });
  };
  beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // One market list each: a list just asked for again is left alone for a minute
  it("is asked for again, and the newer one is shown", async () => {
    serve([600, 5]);
    const { result } = renderHook(() => useMarketCharts([ID]), { wrapper });
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toContain("v=2");
    await vi.advanceTimersByTimeAsync(9_000);
    await waitFor(() => expect(result.current.data?.[ID].series[0].lastPrice).toBe(2));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(2);
  });

  it("is left alone when it is recent, or when the contest has finished", async () => {
    serve([30]);
    renderHook(() => useMarketCharts([ID, "0x00000000000000000000000000000000000000a1"]), { wrapper });
    await waitFor(() => expect(asked).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(1);
    serve([600]);
    renderHook(() => useMarketCharts([ID, "0x00000000000000000000000000000000000000a2"], true), { wrapper });
    await waitFor(() => expect(asked).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(1);
  });
});
