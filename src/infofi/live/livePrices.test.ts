import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TAB_CONTESTS } from "@/utils/contests";
import raw from "./__fixtures__/deep-raw-2026-12-10.json";
import { applyFigures, buildDeepLive } from "./build";
import { l2MarketOutcomes } from "@/utils/l2MarketOutcomes";
import { chartMarketIds, L2_REPOSITORIES } from "./chartMarkets";
import { LIVE_SOURCES, withLivePrices } from "./livePrices";
import { slimRaw, SNAPSHOT_VERSION, type DeepRaw } from "./sources";

const R = raw as unknown as DeepRaw;
const made = Date.parse(R.readAt);
const clone = <T>(v: T) => structuredClone(v);

describe("the prepared answer", () => {
  it("draws exactly the page the full reads draw", () => {
    const slim = JSON.parse(JSON.stringify(slimRaw(R))) as DeepRaw;
    const figures = Object.fromEntries(
      chartMarketIds(R).map((id) => [id, { totalVolumeMarket: "10 sUSDS", totalLiquidityMarket: "5 sUSDS" }]),
    );
    const draw = (r: DeepRaw) => JSON.parse(JSON.stringify(applyFigures(buildDeepLive(r), r, figures, 1.05)));
    expect(draw(slim)).toEqual(draw(R));
  });

  it("leaves the pools and their ticks out", () => {
    expect(JSON.stringify(slimRaw(R))).not.toMatch(/"ticks"|"liquidity"/);
  });

  it("counts the L2 parent's repositories as the market has them", () => {
    expect(L2_REPOSITORIES).toBe(l2MarketOutcomes.length - 1); // all but Invalid
  });

  it("is asked for by index.html in the version the app reads", () => {
    const html = readFileSync("index.html", "utf8");
    expect(html).toContain(`var v="${SNAPSHOT_VERSION}"`);
  });
});

describe("withLivePrices", () => {
  it("refreshes every live contest", () => {
    // A contest people can trade must not be left on the prepared prices: add it to livePrices.ts
    expect(Object.keys(LIVE_SOURCES).sort()).toEqual(TAB_CONTESTS.filter((c) => !c.finished).map((c) => c.id).sort());
  });

  const moved = (asOf: number) => {
    const round3 = clone(R.round3!);
    const [repo] = Object.keys(round3.marketsData);
    round3.marketsData[repo].upPrice = 0.987;
    return { repo, round3: { ...round3, asOf } };
  };

  it("takes a newer read's prices", () => {
    const { repo, round3 } = moved(made + 1000);
    const out = withLivePrices(R, { round3 });
    expect(out.round3!.marketsData[repo].upPrice).toBe(0.987);
    expect(out.readAt).toBe(R.readAt); // the grants were not read again
    const both = withLivePrices(R, { round3, zcashQ4: { ...clone(R.zcashQ4!), asOf: made + 500 } });
    expect(Date.parse(both.readAt)).toBe(made + 500);
  });

  it("keeps the prepared prices over an older or undated read", () => {
    expect(withLivePrices(R, { round3: moved(made - 1).round3 })).toBe(R);
    const undated = clone(moved(0).round3) as { asOf?: number } & NonNullable<DeepRaw["round3"]>;
    delete undated.asOf;
    expect(withLivePrices(R, { round3: undated })).toBe(R);
  });

  it("does not ask for a redraw when nothing moved", () => {
    expect(withLivePrices(R, { round3: { ...clone(R.round3!), asOf: made + 1000 } })).toBe(R);
  });
});
