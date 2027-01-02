import { createElement, lazy, useState, type ComponentProps, type ComponentType } from "react";
import type { View } from "@/utils/views";

/**
 * The views and contest panels as separate files, so a page waits only for its own.
 *
 * A deploy replaces every file's name, and a page opened before it could no longer fetch the ones
 * it is missing. So the rest are fetched in the background as soon as the page is quiet
 * (`loadRestWhenIdle`), and a view that still cannot be had shows its error with a Reload button
 * instead of reloading by itself: a run may be under way in another view.
 */
const loaders: Array<() => Promise<unknown>> = [];

/**
 * A component from its own file, with `preload()` to fetch it ahead.
 *
 * Once the file is here it is drawn at once, not through `lazy`: React keeps a "Loading…" it has
 * shown for at least 300 ms, so a page whose file and data were both ready still came up late.
 * Which of the two is used is settled when the view is mounted: changing it later would remount the
 * view and lose its state.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props: each view keeps its own type
export function view<T extends ComponentType<any>>(load: () => Promise<T>) {
  let loaded: T | undefined;
  const preload = async () => (loaded = await load());
  const Lazy = lazy(async () => ({ default: await preload() }));
  loaders.push(preload);
  function View(props: ComponentProps<T>) {
    const [Component] = useState(() => (loaded ?? Lazy) as ComponentType<ComponentProps<T>>);
    return createElement(Component, props);
  }
  return Object.assign(View, { preload });
}

export const Tab = view(() => import("./Tab").then((m) => m.Tab));
export const DeepEndedPage = view(() => import("@/infofi/DeepEndedPage").then((m) => m.DeepEndedPage));
export const ItemPage = view(() => import("@/infofi/ItemPage").then((m) => m.ItemPage));
export const DeepRunPage = view(() => import("@/infofi/DeepRunPage").then((m) => m.DeepRunPage));
export const LeaderboardPanel = view(() => import("./leaderboard/LeaderboardPanel").then((m) => m.LeaderboardPanel));
export const GuidePage = view(() => import("./pages/GuidePage").then((m) => m.GuidePage));
export const ProfileDialog = view(() => import("./profile/ProfileDialog").then((m) => m.ProfileDialog));
export const RecoverPositions = view(() => import("./RecoverPositions").then((m) => m.RecoverPositions));
export const Round3Withdraw = view(() => import("./Round3Withdraw").then((m) => m.Round3Withdraw));

const originality = () => import("./tabs/OriginalityMarkets");
const zcash = () => import("./tabs/ZcashMarkets");

/** Which component renders each contest (contestTabs.ts) */
export const CONTEST_PANELS: Record<string, ComponentType> = {
  round3: view(() => originality().then((m) => m.OriginalityR3Markets)),
  "zcash-q4": view(() => zcash().then((m) => m.ZcashQ4Markets)),
  "zcash-nu7": view(() => import("./tabs/ZcashNu7Markets").then((m) => m.ZcashNu7Markets)),
  zcash: view(() => zcash().then((m) => m.ZcashMarkets)),
  octant: view(() => import("./tabs/OctantMarkets").then((m) => m.OctantMarkets)),
  "round2-l2": view(() => import("./tabs/L2Markets").then((m) => m.L2Markets)),
  "round2-l1": view(() => import("./tabs/L1Markets").then((m) => m.L1Markets)),
  round2: view(() => originality().then((m) => m.OriginalityMarkets)),
  round1: view(() => import("./tabs/AiMarkets").then((m) => m.AiMarkets)),
};

/**
 * The files of the page being opened, asked for beside the app's rather than after it: otherwise
 * each would wait for the one that names it (app, then view).
 */
export async function preloadRoute(view: View): Promise<void> {
  const views: Partial<Record<View, { preload: () => Promise<unknown> }>> = {
    // Not the contest's own panel: it is under the page, and would hold the page itself back
    markets: Tab,
    item: ItemPage,
    leaderboard: LeaderboardPanel,
    run: DeepRunPage,
    ended: DeepEndedPage,
    guide: GuidePage,
  };
  // A failed one is asked for again when the view is drawn, which then says so
  await views[view]?.preload().catch(() => {});
}

/** One after another, so they never compete with what the visitor is waiting for */
export function loadRestWhenIdle() {
  const idle: (f: () => void) => void =
    typeof window.requestIdleCallback === "function"
      ? (f) => window.requestIdleCallback(f, { timeout: 5_000 })
      : (f) => window.setTimeout(f, 1_000);
  const queue = [...loaders];
  const next = () => {
    const load = queue.shift();
    // A failed one is asked for again when it is opened
    if (load) void load().catch(() => {}).then(() => idle(next));
  };
  window.setTimeout(() => idle(next), 3_000);
}
