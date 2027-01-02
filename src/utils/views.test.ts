import { describe, expect, it } from "vitest";
import {
  contestIdFromPath,
  contestPath,
  itemSlugFromPath,
  PATHS,
  RECOVER_POSITIONS_PATH,
  ROUND3_WITHDRAW_PATH,
  viewFromPath,
} from "./views";

describe("viewFromPath", () => {
  it("maps each view's own path back to it", () => {
    for (const [view, path] of Object.entries(PATHS)) {
      expect(viewFromPath(path)).toBe(view);
    }
  });

  it("opens the withdraw page from its link, whatever the casing or trailing slash", () => {
    expect(ROUND3_WITHDRAW_PATH).toBe("/round3-withdraw");
    expect(viewFromPath("/round3-withdraw")).toBe("round3-withdraw");
    expect(viewFromPath("/round3-withdraw/")).toBe("round3-withdraw");
    expect(viewFromPath("/Round3-Withdraw")).toBe("round3-withdraw");
  });

  it("opens the recovery page from its link", () => {
    expect(RECOVER_POSITIONS_PATH).toBe("/recover-positions");
    expect(viewFromPath("/recover-positions/")).toBe("recover-positions");
    expect(viewFromPath("/Recover-Positions")).toBe("recover-positions");
  });

  it("keeps the leaderboard path working", () => {
    expect(viewFromPath("/leaderboard")).toBe("leaderboard");
    expect(viewFromPath("/leaderboard/")).toBe("leaderboard");
  });

  it("opens a contest's workspace from its path", () => {
    expect(viewFromPath("/contests/round3")).toBe("markets");
    expect(viewFromPath("/Contests/Zcash-Q4/")).toBe("markets");
    expect(contestIdFromPath("/contests/zcash-q4/")).toBe("zcash-q4");
    expect(contestIdFromPath(contestPath("round2-l1"))).toBe("round2-l1");
    expect(contestIdFromPath("/contests")).toBeNull();
    expect(contestIdFromPath("/leaderboard")).toBeNull();
  });

  it("opens an item's own page, which still names its contest", () => {
    expect(viewFromPath("/contests/round3/supranational-blst")).toBe("item");
    expect(viewFromPath("/Contests/Zcash-Q4/LeoDex/")).toBe("item");
    expect(contestIdFromPath("/contests/zcash-q4/leodex")).toBe("zcash-q4");
    expect(itemSlugFromPath("/contests/zcash-q4/leodex/")).toBe("leodex");
    expect(itemSlugFromPath("/contests/zcash-q4")).toBeNull();
  });

  it("keeps the run page path working", () => {
    expect(viewFromPath("/run")).toBe("run");
    expect(viewFromPath("/run/")).toBe("run");
  });

  it("falls back to the contests index for anything else", () => {
    expect(viewFromPath("/")).toBe("contests");
    expect(viewFromPath("")).toBe("contests");
    expect(viewFromPath("/round3")).toBe("contests");
    expect(viewFromPath("/round3-withdraw/extra")).toBe("contests");
    expect(viewFromPath("/contests/round3/one/more")).toBe("contests");
  });

  it("gives every view a distinct path", () => {
    const paths = Object.values(PATHS);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
