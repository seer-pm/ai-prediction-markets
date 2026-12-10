import { describe, expect, it } from "vitest";
import { settlement } from "./build";
import type { DeepRaw } from "./sources";

const base: DeepRaw = { boards: {}, profiles: {}, missing: [], timings: {}, readAt: "2026-12-08T00:00:00Z" };
const zcash = (statuses: string[]) => ({
  marketsData: {},
  markets: statuses.map((marketStatus, i) => ({ id: `0x${i}`, payoutReported: marketStatus === "closed", payoutNumerators: [], marketStatus })),
});

describe("settlement", () => {
  it("reads all, some or none of a contest's markets as closed", () => {
    const s = settlement({
      ...base,
      zcash: zcash(["closed", "closed"]),
      zcashQ4: zcash(["open", "open"]),
      nu7: { markets: [] },
      l2: { marketsData: {}, markets: [{ id: "a", outcomes: [], payoutReported: true, marketStatus: "closed" }, { id: "b", outcomes: [], payoutReported: false, marketStatus: "open" }] },
    });
    expect(s.zcash).toBe("all");
    expect(s["zcash-q4"]).toBe("none");
    expect(s["round2-l2"]).toBe("some");
    expect("zcash-nu7" in s).toBe(false); // no markets: nothing to say
  });

  it("counts Round 2's parent with its children, and reads Round 1 by its reported payout", () => {
    const s = settlement({
      ...base,
      round2: { marketsData: {}, markets: [{ id: "c", marketStatus: "open" }], parentWrappedTokens: [], parentMarketStatus: "closed" },
      round1: { marketsData: {}, wrappedTokens: [], payoutNumerators: ["0", "5", "0"] },
      octant: { marketsData: {}, wrappedTokens: [], payoutNumerators: ["0", "0"], marketStatus: "open" },
    });
    expect(s.round2).toBe("some");
    expect(s.round1).toBe("all");
    expect(s.octant).toBe("none");
  });

  it("leaves out a contest whose source did not load", () => {
    expect(settlement(base)).toEqual({});
  });
});
