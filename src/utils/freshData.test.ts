import { queryClient } from "@/config/queryClient";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchLivePrices } from "./freshData";

const answer = (age?: string) =>
  vi.fn(async () => new Response('{"a":1}', { headers: age === undefined ? {} : { age } }));

describe("fetchLivePrices", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 1_000_000_000 }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("dates the answer by the CDN's age", async () => {
    vi.stubGlobal("fetch", answer("40"));
    expect(await fetchLivePrices(["dated"], "fn")).toEqual({ a: 1, asOf: 1_000_000_000 - 40_000 });
  });

  it("asks once more for an old answer, and not twice within a minute", async () => {
    vi.stubGlobal("fetch", answer("400"));
    const refetch = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
    await fetchLivePrices(["old"], "fn");
    await fetchLivePrices(["old"], "fn");
    expect(refetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledWith({ queryKey: ["old"], exact: true, type: "active" });
  });

  it("leaves a fresh answer alone", async () => {
    vi.stubGlobal("fetch", answer());
    const refetch = vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
    await fetchLivePrices(["fresh"], "fn");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(refetch).not.toHaveBeenCalled();
  });
});
