import type { ComponentType } from "react";
import { TAB_CONTESTS } from "@/utils/contests";
import { AiMarkets } from "./tabs/AiMarkets";
import { L1Markets } from "./tabs/L1Markets";
import { L2Markets } from "./tabs/L2Markets";
import { OctantMarkets } from "./tabs/OctantMarkets";
import { OriginalityMarkets, OriginalityR3Markets } from "./tabs/OriginalityMarkets";
import { ZcashMarkets, ZcashQ4Markets } from "./tabs/ZcashMarkets";
import { ZcashNu7Markets } from "./tabs/ZcashNu7Markets";

/**
 * Which component renders each contest. The id / label / finished flag come from the shared
 * registry (`@/utils/contests`) so the leaderboard job and this workspace cannot disagree about
 * what the contests are.
 */
const CONTEST_COMPONENTS: Record<string, ComponentType> = {
  round3: OriginalityR3Markets,
  "zcash-q4": ZcashQ4Markets,
  "zcash-nu7": ZcashNu7Markets,
  zcash: ZcashMarkets,
  octant: OctantMarkets,
  "round2-l2": L2Markets,
  "round2-l1": L1Markets,
  round2: OriginalityMarkets,
  round1: AiMarkets,
};

export const TABS = TAB_CONTESTS.map((contest) => ({
  ...contest,
  Component: CONTEST_COMPONENTS[contest.id],
}));

export const LIVE_TABS = TABS.filter((tab) => !tab.finished);
export const ARCHIVED_TABS = TABS.filter((tab) => tab.finished);

// The live contest. Keep it in step with the `finished` flags in `@/utils/contests`: landing a
// first-time visitor in the archive would be odd. It also has to be a tab that survives the
// `hidden` filter, or the fallback lands on nothing.
export const DEFAULT_TAB: string = "round3";

export const isOpenableContest = (id: string | null | undefined): id is string =>
  !!id && TABS.some((tab) => tab.id === id);
