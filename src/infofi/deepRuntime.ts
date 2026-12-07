import { createDeep } from "./vendor/deep.js";
import { standalone } from "./vendor/standalone.js";
import "./vendor/chartkit.js";
import type { DeepLive } from "./live-stub";

export const GUIDE_URL = "https://deep-pm.gitbook.io/seer-docs";

export type DeepPageName = "contests" | "contest" | "run" | "leaderboard";

/** The label the winner printed as "Snapshot 20 Oct 2026": here, when the live prices were read */
export function readLabel(data: DeepLive): string {
  const U = (window as any).SeerUI;
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("fixture") === "winner") return U.fmt.snapshot("2026-10-20");
  return "Prices read " + U.fmt.date(data.readAt);
}

export type TradeHook = (el: HTMLElement, model: any, o: any) => { el?: HTMLElement; select: (name: string) => void; focus: () => void };

/**
 * One instance of the winner's Deep page logic, scoped to `root` (several contest pages can be
 * mounted at once). Returns the page functions of the ported deep.js.
 */
export function makeDeep(root: HTMLElement, page: DeepPageName, data: DeepLive, trade?: TradeHook) {
  const { I, K } = standalone({
    root,
    snapshotLabel: readLabel(data),
    marketHref: (chainId: string, id: string) => `https://app.seer.pm/markets/${chainId}/${id}`,
    trade: trade ?? (() => ({ select() {}, focus() {} })),
  });
  return createDeep({ page, D: data.D, DT: data.DT, juror: data.juror, I, K, guideUrl: GUIDE_URL });
}

/** Wires the winner's data-tip / sheet / tab hooks inside a freshly rendered root */
export function initUI(root: HTMLElement) {
  (window as any).SeerUI?.init?.(root);
}
