// In utils/: Netlify deploys every file at the top of netlify/functions as a function.
import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ query: vi.fn(), loadDeepRaw: vi.fn(), middlePaid: true }));
vi.mock("@/config/apollo", () => ({ UniswapGraphQLClient: { query: reads.query } }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));
vi.mock("@/infofi/live/sources", async (real) => ({ ...(await real<object>()), loadDeepRaw: reads.loadDeepRaw }));

import snapshot from "../get-deep-snapshot";
import { serveOriginalityOnChainData } from "./originalityOnChainData";
import { SNAPSHOT_CACHE_HEADERS } from "./cacheHeaders";
import { pricesBehindMs } from "./pricesBehind";
import { WARM_PATHS } from "./warmPaths";

const A = "0x00000000000000000000000000000000000000a1";
const market = { id: A, wrappedTokens: ["0x01", "0x02", "0x03"], collateralToken: "0x04", parentOutcome: 0, marketStatus: "closed" };
const round3 = (search = "") =>
  serveOriginalityOnChainData(new Request(`https://deep.seer.pm/x${search}`), {
    marketList: [{ repo: "a/b", address: A }],
    fetchParent: async () => market,
    fetchMarkets: async () => [market],
    fetchMiddleMarkets: async () => [{ id: "0x0b", payoutReported: reads.middlePaid }],
  } as unknown as Parameters<typeof serveOriginalityOnChainData>[1]);
const cdn = (res: Response) => res.headers.get("Netlify-CDN-Cache-Control");

beforeEach(() => {
  reads.middlePaid = true;
  reads.loadDeepRaw.mockReset();
  reads.query.mockResolvedValue({ data: { pools: [], _meta: { block: { timestamp: Math.floor(Date.now() / 1000) - 30 } } } });
});

describe("Round 3 prices", () => {
  it("are kept for a day only once the markets in the middle have paid out too", async () => {
    expect(cdn(await round3())).toMatch(/stale-while-revalidate=86400/);
    reads.middlePaid = false;
    expect(cdn(await round3())).toMatch(/stale-while-revalidate=660/);
  });

  it("are kept nowhere when a run or a page after a trade asks for them fresh", async () => {
    const res = await round3("?fresh=1");
    expect(cdn(res)).toBeNull();
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("say how far behind the block is they were read at", async () => {
    const { pricesBehindMs: behind } = await (await round3()).json();
    expect(behind).toBeGreaterThanOrEqual(30_000);
    expect(behind).toBeLessThan(35_000);
    expect(pricesBehindMs({ _meta: null })).toBe(0);
  });
});

describe("the prepared answer", () => {
  it("has one copy per version, and no other version is built", async () => {
    expect(SNAPSHOT_CACHE_HEADERS["Netlify-Vary"]).toBe("query=v");
    for (const search of ["", "?v=made-up", "?audit=1"]) {
      const res = await snapshot(new Request(`https://deep.seer.pm/get-deep-snapshot${search}`));
      expect(res.status).toBe(400);
    }
    expect(reads.loadDeepRaw).not.toHaveBeenCalled();
    reads.loadDeepRaw.mockRejectedValue(new Error("down"));
    const warmed = WARM_PATHS.find((path) => path.startsWith("get-deep-snapshot"))!;
    await snapshot(new Request(`https://deep.seer.pm/${warmed}`));
    expect(reads.loadDeepRaw).toHaveBeenCalledTimes(1);
  });
});
