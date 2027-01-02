import type { HoldingsState } from "@/components/contest/contestMine";
import { createDeep } from "./vendor/deep.js";
import { standalone } from "./vendor/standalone.js";
import "./vendor/chartkit.js";
import type { DeepLive } from "./live";
import { seerMarketUrl, type SeerRef } from "@/utils/seerLinks";
import { SETTLEMENT_GUIDE_PATH } from "@/utils/views";

/** deep.js's `guideUrl`: its "How Deep settles →" link (see `SETTLEMENT_GUIDE_PATH`) */
export const GUIDE_URL = SETTLEMENT_GUIDE_PATH;

export type DeepPageName = "contests" | "contest" | "run" | "leaderboard";

/** The label the winner printed as "Snapshot 20 Oct 2026": here, when the live prices were read */
export function readLabel(data: DeepLive): string {
  const U = (window as unknown as { SeerUI: SeerUIApi }).SeerUI;
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("fixture") === "winner") return U.fmt.snapshot("2026-10-20");
  return "Prices read " + U.fmt.date(data.readAt);
}

/** The model and options deep.js passes to K.trade (winner shapes) */
export interface TradeModel {
  id?: string;
  chainId?: string | number;
  /** `seer`: the outcome on Seer; `on`: what its link calls it, where not by `name` */
  outcomes?: { name: string; on?: string; seer?: SeerRef; price?: number | null }[];
}
export type TradeHook = (el: HTMLElement, model: TradeModel | null, o: { outcome?: string; unit?: string } | undefined) => { el?: HTMLElement; select: (name: string) => void; focus: () => void };

/**
 * One instance of the winner's Deep page logic, scoped to `root` (several contest pages can be
 * mounted at once). Returns the page functions of the ported deep.js.
 */
export interface PageEnv {
  contestId?: string;
  /** The contest a bare /run opens (`firstRunContest`) */
  firstContest?: string;
  /** Run page: where the file read last is kept across a redraw */
  keep?: { file?: unknown };
  /** Contest page: the row picked last, so that new data doesn't move the trade card to another one */
  picked?: { key?: string };
  navigate: (path: string) => void;
  setTitle?: (title: string) => void;
  tradebar?: (on: boolean) => void;
  /** addEventListener whose listener the page removes when it unmounts */
  listen: (target: EventTarget, type: string, fn: EventListener) => void;
  /**
   * The ranking's line of the reader's own figures for a row, if any (contest page). Only that row
   * is drawn a line taller.
   */
  mine?: (contestId: string, row: { key: string; name: string }) => { html: string; text: string } | null;
  /**
   * What the trade wallet holds, for the ranking's "Mine" switch (contest page). `on`, whether it is
   * pressed, lives here so that it survives a redraw of the page.
   */
  holdings?: {
    on: boolean;
    state: HoldingsState;
    /** The deprecated trade wallet is the one in use */
    isOld: boolean;
    has: (row: { key: string }) => boolean;
    count: number;
  };
  /** The ranking's "Asked for" column: what an item asked for, written out (contest page) */
  asked?: (name: string) => string | undefined;
  /** The ranking's "Read" link: the address of an item's own page, where it has one (contest page) */
  pageOf?: (name: string) => string | undefined;
  /** The ranking, once drawn: `refresh()` redraws its rows */
  onTree?: (tree: { refresh: () => void }) => void;
}

/** The winner's SeerUI (src/infofi/vendor/ui.js), the parts the app calls */
interface SeerUIApi {
  fmt: { snapshot: (iso?: string) => string; date: (iso: string) => string };
  init?: (root: HTMLElement) => void;
  sheet?: { open: (el: HTMLElement) => void; close: () => void };
}
const seerUI = () => (window as unknown as { SeerUI?: SeerUIApi }).SeerUI;

export function makeDeep(root: HTMLElement, page: DeepPageName, data: DeepLive, trade: TradeHook | undefined, env: PageEnv) {
  const { I, K } = standalone({
    root,
    snapshotLabel: readLabel(data),
    marketHref: (chainId: string, id: string) => seerMarketUrl({ chainId: Number(chainId), id }),
    trade: trade ?? (() => ({ select() {}, focus() {} })),
  });
  return createDeep({
    page, D: data.D, DT: data.DT, juror: data.juror, I, K, guideUrl: GUIDE_URL, seerHref: seerMarketUrl,
    setTitle: () => {}, tradebar: () => {}, ...env,
  });
}

/** One row of a contest's ranking, as deep.js draws it */
export interface RankingRow {
  name: string;
  /** Its price in percent: YES, or "more original" */
  value: number | null;
  /** The other side's, where the two are separate prices */
  down?: number | null;
  seer?: SeerRef;
  /** That other side's own outcome: two of them in one market */
  seerDown?: SeerRef;
}

/**
 * The rows of a contest's ranking, without drawing them: an item's page shows the very price the ranking
 * does, for every contest that has one.
 */
export function rankingRows(data: DeepLive, contestId: string): RankingRow[] {
  const nowhere = document.createElement("div");
  const deep = makeDeep(nowhere, "contest", data, undefined, { navigate: () => {}, listen: () => {} });
  const contest = deep.contest(contestId);
  return contest ? deep.data(contest).rows : [];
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
  seerUI()?.init?.(root);
}

/**
 * Closes the sheet open inside `root`, if any, and returns its id. Call it before a page's markup is
 * thrown away (a redraw with new data, the page hidden): ui.js keeps the dark scrim on <body>, so
 * a sheet removed while open left only the scrim on screen (Octant's calibration dots on a phone).
 */
export function closeSheetIn(root: HTMLElement | null): string | null {
  const open = root?.querySelector<HTMLElement>('.ef-sheet[data-open="true"]');
  if (!open) return null;
  seerUI()?.sheet?.close();
  return open.id || null;
}

/** Opens the sheet with this id inside `root` (the trade sheet again, after a redraw) */
export function openSheetIn(root: HTMLElement, id: string) {
  const el = root.querySelector<HTMLElement>(`#${id}`);
  if (el) seerUI()?.sheet?.open(el);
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

/** Each section's height as last drawn, for one window width (see `keepHeights`) */
let drawn: { width: number; heights: Map<string, number> } = { width: 0, heights: new Map() };

/**
 * Keeps a page's sections at their height while it is drawn again.
 *
 * deep.js draws a section further down only once it nears the screen. Drawn again (newer prices, or
 * the app taking over from the first screen), the ones already passed would be empty until scrolled
 * back to, and the text being read would jump. Call it before drawing; returns the clean-up.
 */
export function keepHeights(root: HTMLElement): () => void {
  if (typeof ResizeObserver === "undefined" || typeof IntersectionObserver === "undefined") return () => {};
  if (drawn.width !== window.innerWidth) drawn = { width: window.innerWidth, heights: new Map() };
  const { width, heights } = drawn;
  const sections = [...root.querySelectorAll<HTMLElement>("section[id]")];
  const held = sections.filter((s) => heights.has(s.id));
  for (const s of held) s.style.minHeight = `${heights.get(s.id)}px`;

  const sizes = new ResizeObserver(() => {
    if (window.innerWidth !== width) held.forEach((s) => (s.style.minHeight = ""));
    else for (const s of sections) if (s.offsetHeight) heights.set(s.id, s.offsetHeight);
  });
  sections.forEach((s) => sizes.observe(s));
  // On screen it is drawn, and free to change size again (a list opened or closed)
  const timers: number[] = [];
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries)
      if (e.isIntersecting) {
        seen.unobserve(e.target);
        timers.push(window.setTimeout(() => ((e.target as HTMLElement).style.minHeight = ""), 1000));
      }
  });
  held.forEach((s) => seen.observe(s));
  return () => {
    sizes.disconnect();
    seen.disconnect();
    timers.forEach((t) => window.clearTimeout(t));
  };
}
