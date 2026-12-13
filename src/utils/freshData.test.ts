import { queryClient } from "@/config/queryClient";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchLivePrices, isFromBeforeOwnTrade, readPricesForRun, refreshAfterOwnTrade } from "./freshData";

const NOW = 1_000_000_000;
const OLD = "400";

/** The server: each request is answered with the next of `ages` (the CDN's, in s), the last repeated */
const server = (...answers: Array<{ age?: string; body?: object; fails?: boolean }>) => {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const { age, body = { a: 1 }, fails } = answers[Math.min(asked.length, answers.length - 1)];
      asked.push(new URL(url).search);
      if (fails) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(body), { headers: age ? { age } : {} });
    }),
  );
  return asked;
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  queryClient.clear();
  window.localStorage.clear();
  useOwnTradeStore.setState({ at: 0 });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("fetchLivePrices", () => {
  it("dates the answer by the CDN's age, and by how far the indexer was behind", async () => {
    server({ age: "40", body: { a: 1, pricesBehindMs: 5_000 } });
    expect(await fetchLivePrices(["dated"], "fn")).toMatchObject({ a: 1, asOf: NOW - 45_000 });
  });

  it("asks again for an old answer until it is new: after 8, 16 and 24 s, then not for a minute", async () => {
    server({ age: OLD });
    const at: number[] = [];
    vi.spyOn(queryClient, "refetchQueries").mockImplementation(async (filters) => {
      expect(filters).toEqual({ queryKey: ["old"], exact: true, type: "active" });
      at.push((Date.now() - NOW) / 1000);
      await fetchLivePrices(["old"], "fn"); // what the page's query does
    });
    await fetchLivePrices(["old"], "fn");
    await fetchLivePrices(["old"], "fn"); // a second reader does not add one
    await vi.advanceTimersByTimeAsync(100_000);
    expect(at).toEqual([8, 24, 48]);
    await vi.advanceTimersByTimeAsync(60_000);
    await fetchLivePrices(["old"], "fn"); // opened again later
    await vi.advanceTimersByTimeAsync(8_000);
    expect(at).toHaveLength(4);
  });

  it("stops asking once a new answer is in", async () => {
    server({ age: OLD }, { age: OLD }, {});
    const refetch = vi
      .spyOn(queryClient, "refetchQueries")
      .mockImplementation(async () => void (await fetchLivePrices(["lands"], "fn")));
    await fetchLivePrices(["lands"], "fn");
    await vi.advanceTimersByTimeAsync(100_000);
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("leaves a fresh answer alone, and a contest that has paid out", async () => {
    server({}, { age: OLD, body: { markets: [{ marketStatus: "closed" }] } });
    const refetch = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
    await fetchLivePrices(["fresh"], "fn");
    await fetchLivePrices(["settled"], "fn");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(refetch).not.toHaveBeenCalled();
  });

  it("never goes back to an older copy than the page already has", async () => {
    queryClient.setQueryData(["held"], { a: "newer", asOf: NOW - 10_000 });
    server({ age: OLD });
    expect(await fetchLivePrices(["held"], "fn")).toEqual({ a: "newer", asOf: NOW - 10_000 });
  });
});

describe("after the user's own trade", () => {
  it("reads past the CDN, whose copy may be from before it, also after a reload", async () => {
    const asked = server({});
    vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
    refreshAfterOwnTrade("prices");
    expect(Number(window.localStorage.getItem("deep-own-trade-at"))).toBe(NOW);
    vi.setSystemTime(NOW + 60_000);
    await fetchLivePrices(["prices"], "fn", { round: "zcash-q4" });
    expect(asked).toEqual(["?round=zcash-q4&fresh=1"]);
    vi.setSystemTime(NOW + 20 * 60_000);
    await fetchLivePrices(["prices"], "fn", { round: "zcash-q4" });
    expect(asked[1]).toBe("?round=zcash-q4");
  });

  it("asks again while the answer is still from before it, however fresh the answer itself", async () => {
    useOwnTradeStore.setState({ at: NOW - 3_000 });
    server({ body: { a: 1, pricesBehindMs: 10_000 } });
    const refetch = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
    await fetchLivePrices(["lagging"], "fn");
    await vi.advanceTimersByTimeAsync(8_000);
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe("after a trade in one contest, the other one open in the same visit", () => {
  const ROUND_3 = ["fetchOriginalityMarketsData", "r3"];
  const ZCASH = ["fetchZcashMarketsData", "q4"];
  it.each([
    ["Round 3", "fetchOriginalityMarketsData"],
    ["Zcash", "fetchZcashMarketsData"],
  ])("%s traded: both are read again, once, so neither stays marked as from before it", async (_name, traded) => {
    const asked = server({});
    for (const queryKey of [ROUND_3, ZCASH]) {
      await queryClient.prefetchQuery({ queryKey, queryFn: () => fetchLivePrices(queryKey, "fn") });
    }
    await vi.advanceTimersByTimeAsync(5_000);
    refreshAfterOwnTrade(traded);
    const marked = () =>
      [ROUND_3, ZCASH].map((key) => isFromBeforeOwnTrade(queryClient.getQueryData<{ asOf: number }>(key)!.asOf));
    expect(marked()).toEqual([true, true]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(marked()).toEqual([false, false]);
    expect(asked).toHaveLength(4);
  });
});

describe("readPricesForRun", () => {
  const run = () => {
    const result = readPricesForRun(["run"], "fn").then(
      (data) => ({ data, error: undefined }),
      (error: Error) => ({ data: undefined, error }),
    );
    return vi.advanceTimersByTimeAsync(120_000).then(() => result);
  };

  it("reads past every cache, and leaves what it read on the page", async () => {
    const asked = server({ body: { a: 2 } });
    const { data } = await run();
    expect(data).toEqual({ a: 2, asOf: NOW });
    expect(asked).toEqual(["?fresh=1"]);
    expect(queryClient.getQueryData(["run"])).toEqual(data);
  });

  it("refuses prices from before the user's own last trade", async () => {
    useOwnTradeStore.setState({ at: NOW + 30_000 });
    server({});
    expect((await run()).error?.message).toBe(
      "The newest prices available are still from before your last trade. Nothing was traded.",
    );
    expect(queryClient.getQueryData(["run"])).toBeUndefined();
  });

  it("refuses prices the indexer has let get old", async () => {
    server({ body: { pricesBehindMs: 10 * 60_000 } });
    expect((await run()).error?.message).toMatch(/10 minutes old\. Nothing was traded/);
  });

  it("tries a few times before it gives up, and never falls back on what the page has", async () => {
    queryClient.setQueryData(["run"], { a: "page", asOf: NOW });
    const asked = server({ fails: true });
    expect((await run()).error?.message).toBe("The current prices could not be read. Nothing was traded.");
    expect(asked).toHaveLength(4);
    server({ fails: true }, { body: { a: 3 } });
    expect((await run()).data).toMatchObject({ a: 3 });
  });
});
