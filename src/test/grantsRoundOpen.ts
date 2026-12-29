import type * as Contests from "@/utils/contests";

/**
 * For tests of what an open grants round does (the Run page's agent side, a yes/no contest's trade
 * card): the contest list with Zcash Round 2 still open. Used as
 * `vi.mock("@/utils/contests", async (original) => grantsRoundOpen(await original()))`.
 */
export function grantsRoundOpen(contests: typeof Contests) {
  const round = contests.DEEP_CONTESTS.find((contest) => contest.id === "zcash-q4")!;
  (round as Contests.Contest).finished = false;
  return contests;
}
