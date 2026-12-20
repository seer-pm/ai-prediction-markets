/**
 * The shapes the winner's Deep renderer (src/infofi/vendor/deep.js) reads, filled from live data.
 *
 * They mirror the winner's fixtures field for field: `D.deep` is `SEER_DATA.deep`
 * (design-system/data.js), `DT` is `window.DEEP_TREE` (designs/infofi/deep/tree-data.js) and
 * `juror` is what `Infofi.model.fromSnapshot()` returns for the Round 2 · L1 juror-weight market.
 * Percentages are 0–100, prices in DT are fractions of 1. A value nobody publishes is `null`, and
 * the renderer prints "not published" or leaves the row out. Nothing here is ever made up.
 *
 * Fields that are not in the winner's fixtures are marked "added".
 */

import type { ContestCsvFormat } from "../../utils/csvFormats";

export type ContestStatus = "live" | "ended" | "incorrect";

export type CsvFormat = ContestCsvFormat;

/** One outcome of a contest, as a predictions file names it */
export interface FileOutcome {
  /** The file's cells for it, by column, without the value: `{ repo: "ethereum/go-ethereum" }` */
  cells: Record<string, string>;
  /** What the outcome is, where its cells are only numbers (a ballot question and its answer) */
  label?: string;
  /** The market's number in the file's own unit (0-1, or 0-100 for a percent column); null: no price */
  market: number | null;
}

export interface DeepContest {
  id: string;
  label: string;
  /** Card eyebrow; the winner sets it on two contests only. */
  eyebrow?: string;
  status: ContestStatus;
  hiddenFromSwitcher: boolean;
  /** The contest that replaced an incorrect one. */
  replacedBy?: string;
  notice?: string;
  /** The winner's fallback for `question(c)`. Null: the app has no chart titles to offer. */
  screenTitles: string[] | null;
  mechanism: string;
  /** Added: the app's one-line question (`CONTEST_COPY`). deep.js has its own map, but not for zcash-q4. */
  question: string | null;
  outcomeCount: number | null;
  outcomeUnit: string;
  /** USD, from the chart figures the app shows. Null until they load, or where the app shows none. */
  volumeUsd: number | null;
  liquidityUsd: number | null;
  /**
   * Why a figure the contest does have is null: "reading" while the pool figures or the sUSDS→USD
   * rate load, "unread" when one of those reads failed. Absent: the contest has no such figure.
   */
  figureNote?: "reading" | "unread";
  /** The app prints these with "~": a conditional market valued at an even share of its parent. */
  valuesApproximate: boolean;
  csv: CsvFormat | null;
  /** Wallets on the contest's leaderboard; null where it has none (the incorrect set). */
  leaderboardWallets: number | null;
}

export interface OctantRow {
  project: string;
  marketPct: number | null;
  samplePredictionPct: number | null;
  predictionMinusMarketPp: number | null;
  side: "Above market" | "Below market" | "At market" | null;
  resolvedPct: number | null;
  resolvedMinusMarketPp: number | null;
}

export interface FeaturedContest {
  contestId: "octant";
  question: string;
  columns: Record<"marketPct" | "samplePredictionPct" | "resolvedPct", string>;
  sums: { marketPct: number; samplePredictionPct: number; resolvedPct: number | null };
  rows: OctantRow[];
}

export interface GrantRow {
  proposal: string;
  yesPct: number | null;
  noPct: number | null;
  yesPlusNoPct: number | null;
  /** Null while the market is unresolved (zcash-q4). */
  result: "Yes" | "No" | null;
  marketCalledIt: boolean | null;
}

export interface GrantsSummary {
  contestId: string;
  proposals: number;
  /** Over the resolved proposals with a YES price; null when none are resolved. */
  calledWrongAt50pct: number | null;
  brierScore: number | null;
  note: string;
  rows: GrantRow[];
}

export interface Nu7Question {
  q: string;
  topic: string;
  question: string;
  outcomes: { outcome: string; pricePct: number | null; won: boolean | null }[];
  favourite: string | null;
  winner: string | null;
  favouriteWon: boolean | null;
}

export interface MarketWasWrong {
  headline: { contestId: string; proposal: string; yesPct: number; result: "Yes" | "No" } | null;
  zcashGrants: GrantsSummary | null;
  /** Added: the same summary per Zcash grants contest, so zcash-q4 has rows too. */
  zcashGrantsByContest: Record<string, GrantsSummary>;
  round1: { note: string; headline: { repo: string; marketPct: number | null; resolvedPct: number | null } | null; rows: { repo: string; marketPct: number | null; resolvedPct: number | null }[] } | null;
  zcashNu7: Nu7Question[];
}

export interface LeaderboardRow {
  rank: number;
  /** The wallet's Deep profile name; null when it has none (the renderer prints the address). */
  label: string | null;
  address: string;
  pnlUsd: number;
  volumeUsd: number;
  roiPct: number | null;
  marketCount: number;
  /** How many extra wallets are folded into this row (the API returns their addresses). */
  mergedWallets: number;
  score: number | null;
}

export interface ContestBoard {
  wallets: number;
  updatedAt: string | null;
  /** The first three rows: what the winner's leaderboard shows for a contest. */
  top3: LeaderboardRow[];
  /** Added: the whole board, up to 200 rows. */
  rows: LeaderboardRow[];
}

export interface DeepLeaderboard {
  scope: "global";
  period: "all";
  sortBy: "pnl";
  unit: "USD";
  updatedAt: string | null;
  wallets: number;
  periods: string[];
  sortOptions: string[];
  copy: string;
  scoreNote: string;
  rows: LeaderboardRow[];
  perContest: Record<string, ContestBoard>;
}

export interface DeepStrategy {
  steps: string[];
  stepCopy: Record<"mint" | "sell" | "merge" | "buy" | "yesNoArb", string>;
  runStates: string[];
  errors: string[];
  redeem: { title: string; body: string; action: string };
  /** Left out: the winner's sentence is not in the app. */
  tradeWallet?: string;
  /** The winner's note about its own capture; not set. */
  unverifiedNote?: string;
}

export interface OriginalitySample {
  contestId: "round3";
  copyOnPage: string;
  upPlusDownRange: [number, number] | null;
  upPlusDownMean: number | null;
  top10ByUp: { repo: string; up: number; down: number; upPlusDown: number }[];
}

/** SEER_DATA.deep */
export interface DeepData {
  snapshotDate: string;
  sources: string[];
  app: { name: string; url: string; chain: string; collateral: string };
  contests: DeepContest[];
  featuredContest: FeaturedContest | null;
  marketWasWrong: MarketWasWrong;
  liveContestSample: OriginalitySample | null;
  round2L1TopWeights: { repo: string; marketPct: number }[];
  leaderboard: DeepLeaderboard | null;
  strategy: DeepStrategy;
  /** Added: sources that failed on this read; their sections are empty or null. */
  missing: string[];
}

export interface OriginalityTreeRow {
  repo: string;
  /** Fractions of 1. Rows with no price on either side are left out. */
  up: number;
  down: number;
  market: string;
}

/** window.DEEP_TREE */
export interface DeepTree {
  snapshot: string;
  sources: string[];
  chain: "OP Mainnet";
  originality: OriginalityTreeRow[];
  originalityR2: OriginalityTreeRow[];
  /** repo -> its dependencies as [name, price 0–1], largest first; unpriced ones left out. */
  dependencies: Record<string, { market: string; deps: [string, number][] }>;
}

/** Infofi.model.fromSnapshot() for the juror-weight market */
export interface JurorModel {
  source: "deep";
  id: string;
  chainId: "10";
  chain: "OP Mainnet";
  title: string;
  type: "categorical";
  status: string;
  resolved: boolean;
  outcomes: {
    name: string;
    /** Pool price, percent 0–100; null without a pool. */
    price: number | null;
    isInvalid: boolean;
    isWinner: boolean;
    /** payoutNumerators as shares summing to 1; null before the payout is reported. */
    payout: number | null;
  }[];
  liquidityUSD: number | null;
  volumeUSD: number | null;
  collateral: string;
  url: string;
}

/**
 * How far a contest's result is in: "all" of its markets have settled, "some" of them (those redeem
 * now, the rest as they settle), or "none" yet.
 */
export type Settlement = "all" | "some" | "none";

export interface DeepLive {
  D: { deep: DeepData };
  DT: DeepTree;
  juror: JurorModel | null;
  /** ISO time the prices were read */
  readAt: string;
  /**
   * Added (not in the winner's data): contest id -> how far its result is in. A contest whose
   * source did not load is absent; the winner's fixture has none.
   */
  settlement?: Record<string, Settlement>;
  /** Added: contest id -> every outcome its file can name. Live contests whose source loaded. */
  fileOutcomes?: Record<string, FileOutcome[]>;
}
