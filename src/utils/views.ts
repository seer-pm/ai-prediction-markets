/**
 * Top-level views.
 *
 * `contests` is the index at `/`: what is live, what has ended, how to take part. `markets` is one
 * contest's workspace at `/contests/<id>` (its chart, table and run actions; the id picks the
 * contest), and `item` one of its entries in words at `/contests/<id>/<item>`, for the entries that have
 * a file in `content/` (see `src/items`). `run` is where a person's agent takes part: with the agent skill, or with a CSV uploaded
 * here (`?with=agent|csv`, beside `?id=`; see `./agentContests`). The leaderboard
 * is not a contest (it spans all of them), so it is a page of its own.
 *
 * `round3-withdraw` is the first Round 3 market set, which was built wrongly and replaced. Nothing
 * in the app links to it: the people who traded it are sent its address directly, and everyone else
 * never sees it.
 *
 * `recover-positions` moves outcome tokens back into the trade wallet for people who used the
 * "Withdraw tokens" button removed on 2026-11-03. Also unlinked: it is sent to those people only.
 *
 * `guide` is the user guide at `/guide/<slug>` (`beginner`, `advanced`): Markdown from
 * `src/content/guides`, opened by the header's Guide link.
 *
 * `ended` lists the contests that have closed, with who got the funding and how well the market did.
 *
 * The URL is the source of truth, so a view is linkable and survives a reload. This needs the
 * SPA redirect in `netlify.toml`; without it a direct hit on a path 404s.
 */
export type View =
  | "contests"
  | "markets"
  | "item"
  | "run"
  | "leaderboard"
  | "ended"
  | "round3-withdraw"
  | "recover-positions"
  | "guide";

export const ROUND3_WITHDRAW_PATH = "/round3-withdraw";
export const RECOVER_POSITIONS_PATH = "/recover-positions";
export const CONTESTS_PATH = "/contests";
export const ENDED_PATH = "/ended";
export const GUIDE_PATH = "/guide";
/**
 * Where a contest page's "How Deep settles →" link goes (deep.js's `guideUrl`, passed through
 * `src/infofi/deepRuntime.ts`): the advanced guide's settlement section. deep.js opens it in a new
 * tab; that is in the vendored file, left as is.
 */
export const SETTLEMENT_GUIDE_PATH = `${GUIDE_PATH}/advanced#how-a-contest-settles`;

/** The Run page's "How it works, in the guide →" */
export const AGENT_GUIDE_PATH = `${GUIDE_PATH}/beginner#use-your-ai-agent`;

/** Every view with one address of its own: an item page has one for each item */
export const PATHS: Record<Exclude<View, "item">, string> = {
  contests: "/",
  markets: CONTESTS_PATH,
  run: "/run",
  leaderboard: "/leaderboard",
  ended: ENDED_PATH,
  "round3-withdraw": ROUND3_WITHDRAW_PATH,
  "recover-positions": RECOVER_POSITIONS_PATH,
  guide: `${GUIDE_PATH}/beginner`,
};

/**
 * Where an address that moved now is, or null. The closed contests and the funding map were on the
 * start page until they got a page of their own, and links to them are about.
 */
export function movedPath({ pathname, search, hash }: { pathname: string; search: string; hash: string }): string | null {
  if (pathname !== "/") return null;
  const map = new URLSearchParams(search).get("view") === "map";
  return map || hash === "#dp-ix-contests" ? `${ENDED_PATH}${search}` : null;
}

/**
 * Whether the address names a place on its page: a repository in the start page's funding tree, or
 * the map on the Ended contests page. The page scrolls there itself, so the app must not then take it
 * to the top.
 */
export function namesAPlace({ pathname, search }: { pathname: string; search: string }): boolean {
  const query = new URLSearchParams(search);
  if (pathname === "/") return query.has("repo");
  return viewFromPath(pathname) === "ended" && query.get("view") === "map";
}

/** Tolerate a trailing slash and any casing, so `/Leaderboard/` is not silently the index. */
function normalise(pathname: string): string {
  return pathname.replace(/\/+$/, "").toLowerCase();
}

export function viewFromPath(pathname: string): View {
  const path = normalise(pathname);
  if (path === PATHS.leaderboard) return "leaderboard";
  if (path === PATHS.run) return "run";
  if (path === ENDED_PATH) return "ended";
  if (path === PATHS["round3-withdraw"]) return "round3-withdraw";
  if (path === PATHS["recover-positions"]) return "recover-positions";
  if (path === GUIDE_PATH || /^\/guide\/[a-z0-9-]+$/.test(path)) return "guide";
  if (path === CONTESTS_PATH || /^\/contests\/[a-z0-9-]+$/.test(path)) return "markets";
  if (/^\/contests\/[a-z0-9-]+\/[a-z0-9-]+$/.test(path)) return "item";
  return "contests";
}

/** The contest a path names, if any: `/contests/zcash-q4` and its items' pages give `zcash-q4`. */
export function contestIdFromPath(pathname: string): string | null {
  const match = /^\/contests\/([a-z0-9-]+)(?:\/[a-z0-9-]+)?$/.exec(normalise(pathname));
  return match ? match[1] : null;
}

/** The item a path names: `/contests/zcash-q4/leodex` gives `leodex`. */
export function itemSlugFromPath(pathname: string): string | null {
  const match = /^\/contests\/[a-z0-9-]+\/([a-z0-9-]+)$/.exec(normalise(pathname));
  return match ? match[1] : null;
}

export function contestPath(contestId: string): string {
  return `${CONTESTS_PATH}/${contestId}`;
}

/** The guide a path names: `/guide/advanced` gives `advanced`, a bare `/guide` the beginner guide. */
export function guideSlugFromPath(pathname: string): string | null {
  const path = normalise(pathname);
  if (path === GUIDE_PATH) return "beginner";
  const match = /^\/guide\/([a-z0-9-]+)$/.exec(path);
  return match ? match[1] : null;
}
