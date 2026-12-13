import { queryClient } from "@/config/queryClient";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import raw from "./__fixtures__/deep-raw-2026-12-10.json";
import { deepCoreQuery } from "./deepCore";
import { SNAPSHOT_VERSION } from "./sources";

const SNAPSHOT = "get-deep-snapshot";
const w = window as unknown as { __deepSnapshot?: { v: string; response: Promise<Response | null> } };
const snapshot = () => Response.json({ raw: { ...raw, readAt: new Date().toISOString() }, figures: {}, susdsUsd: 1 });
const after = <T>(ms: number, value: () => T) => new Promise<T>((resolve) => setTimeout(() => resolve(value()), ms));

/** The functions the page reads itself answer at once; the prepared answer as given */
let asked: string[];
const serve = (prepared: () => Promise<Response>) => {
  asked = [];
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    asked.push(url);
    return url.includes(SNAPSHOT) ? prepared() : after(100, () => Response.json({}));
  }));
};
const read = async (ms: number) => {
  const start = Date.now();
  const result = queryClient.fetchQuery(deepCoreQuery).then((core) => ({ core, took: Date.now() - start }));
  await vi.advanceTimersByTimeAsync(ms);
  return result;
};

beforeEach(() => {
  vi.useFakeTimers();
  queryClient.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete w.__deepSnapshot;
});

describe("the prepared answer", () => {
  it("is not asked for a second time when the one index.html asked for failed", async () => {
    serve(() => Promise.resolve(snapshot()));
    w.__deepSnapshot = { v: SNAPSHOT_VERSION, response: after(10_000, () => new Response("{}", { status: 503 })) };
    const { core, took } = await read(30_000);
    expect(core.prepared).toBe(false);
    expect(asked.filter((url) => url.includes(SNAPSHOT))).toEqual([]);
    expect(took).toBeLessThan(11_000);
  });

  it("is waited for 12 s, then the page reads the contests itself", async () => {
    serve(() => new Promise(() => {}));
    const { core, took } = await read(30_000);
    expect(core.prepared).toBe(false);
    expect(took).toBe(12_100);
  });

  it("is still used when it comes in before the page's own reads are done", async () => {
    serve(() => after(12_050, snapshot));
    const { core, took } = await read(30_000);
    expect(core.prepared).toBe(true);
    expect(took).toBe(12_050);
  });
});
