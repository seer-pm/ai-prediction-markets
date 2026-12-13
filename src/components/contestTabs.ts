import { TAB_CONTESTS } from "@/utils/contests";
import { CONTEST_PANELS } from "./lazyViews";

/**
 * Which component renders each contest is in ./lazyViews. The id / label / finished flag come from
 * the shared registry (`@/utils/contests`) so the leaderboard job and this workspace cannot disagree
 * about what the contests are.
 */
export const TABS = TAB_CONTESTS.map((contest) => ({
  ...contest,
  Component: CONTEST_PANELS[contest.id],
}));

export const LIVE_TABS = TABS.filter((tab) => !tab.finished);
export const ARCHIVED_TABS = TABS.filter((tab) => tab.finished);

// The live contest. Keep it in step with the `finished` flags in `@/utils/contests`: landing a
// first-time visitor in the archive would be odd. It also has to be a tab that survives the
// `hidden` filter, or the fallback lands on nothing.
export const DEFAULT_TAB: string = "round3";

export const isOpenableContest = (id: string | null | undefined): id is string =>
  !!id && TABS.some((tab) => tab.id === id);
