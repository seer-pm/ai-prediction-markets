import { describe, expect, it } from "vitest";
import raw from "./__fixtures__/deep-raw-2026-12-10.json";
import { applyFigures, buildDeepLive } from "./build";
import { contestChartMarkets } from "./chartMarkets";
import type { DeepRaw } from "./sources";

const R = raw as unknown as DeepRaw;
const note = (l: ReturnType<typeof buildDeepLive>, id: string) => l.D.deep.contests.find((c) => c.id === id)?.figureNote;

// A missing volume or liquidity reads "reading…" or "couldn't read", never "not published" (audit D8)
describe("applyFigures figureNote", () => {
  const live = buildDeepLive(R);

  it("says reading while the figures load, and unread once their read failed", () => {
    expect(note(applyFigures(live, R, undefined, undefined, true), "round3")).toBe("reading");
    expect(note(applyFigures(live, R, undefined, undefined, false), "round3")).toBe("unread");
    expect(note(applyFigures(live, R, {}, undefined, false), "octant")).toBe("unread");
  });

  it("leaves contests that have no figure alone", () => {
    expect(contestChartMarkets(R).round1).toBeUndefined();
    expect(note(applyFigures(live, R, undefined, undefined, false), "round1")).toBeUndefined();
  });

  it("marks a partly read set unread, and a whole one not at all", () => {
    const ids = contestChartMarkets(R).zcash.ids;
    const all = Object.fromEntries(ids.map((id) => [id, { totalVolumeMarket: "10 sUSDS", totalLiquidityMarket: "5 sUSDS" }]));
    const ok = applyFigures(live, R, all as never, 1.05);
    expect(note(ok, "zcash")).toBeUndefined();
    expect(ok.D.deep.contests.find((c) => c.id === "zcash")?.volumeUsd).toBeGreaterThan(0);
    const part = Object.fromEntries(ids.slice(1).map((id) => [id, { totalVolumeMarket: "10 sUSDS", totalLiquidityMarket: "5 sUSDS" }]));
    expect(note(applyFigures(live, R, part as never, 1.05), "zcash")).toBe("unread");
  });
});
