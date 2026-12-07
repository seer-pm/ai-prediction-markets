import { createDeep } from "./vendor/deep.js";
import { standalone } from "./vendor/standalone.js";
import "./vendor/chartkit.js";
import type { DeepLive } from "./live";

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
export interface PageEnv {
  contestId?: string;
  navigate: (path: string) => void;
  setTitle?: (title: string) => void;
  tradebar?: (on: boolean) => void;
  /** addEventListener whose listener the page removes when it unmounts */
  listen: (target: EventTarget, type: string, fn: EventListener) => void;
}

export function makeDeep(root: HTMLElement, page: DeepPageName, data: DeepLive, trade: TradeHook | undefined, env: PageEnv) {
  const { I, K } = standalone({
    root,
    snapshotLabel: readLabel(data),
    marketHref: (chainId: string, id: string) => `https://app.seer.pm/markets/${chainId}/${id}`,
    trade: trade ?? (() => ({ select() {}, focus() {} })),
  });
  return createDeep({
    page, D: data.D, DT: data.DT, juror: data.juror, I, K, guideUrl: GUIDE_URL,
    setTitle: () => {}, tradebar: () => {}, ...env,
  });
}

/** A listener registry for one page instance: `listen` for the page, `off()` on unmount */
export function listeners() {
  const offs: Array<() => void> = [];
  return {
    listen: (t: EventTarget, type: string, fn: EventListener) => {
      t.addEventListener(type, fn);
      offs.push(() => t.removeEventListener(type, fn));
    },
    off: () => offs.splice(0).forEach((f) => f()),
  };
}

/** Wires the winner's data-tip / sheet / tab hooks inside a freshly rendered root */
export function initUI(root: HTMLElement) {
  (window as any).SeerUI?.init?.(root);
}

const versions = new WeakMap<object, number>();
let nextVersion = 1;
/** A number per data object: part of a page's React key, so each redraw starts from fresh markup */
export function dataVersion(data: object | null | undefined): number {
  if (!data) return 0;
  let v = versions.get(data);
  if (!v) versions.set(data, (v = nextVersion++));
  return v;
}
