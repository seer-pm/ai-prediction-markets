import { DECIMALS } from "@/utils/constants";
import { formatSignedWeight, formatTokenAmount, formatWeight, preciseTokenAmount, preciseValue } from "@/utils/format";
import { useEffect } from "react";
import { useContest } from "./contestState";

/**
 * The reader's own figures for one ranking row on the contest page: what the old positions table
 * showed per row (balance, the file's target, the difference to the market), now a line under the
 * winner's ranking row (deep.js `tree`, `env.mine`).
 */
export interface MineCell {
  label: string;
  value: string;
  /** Full precision, for the hover title */
  title?: string;
  tone?: "pos" | "neg";
  /** The trade wallet holds this outcome */
  held?: true;
}
/** By deep.js's row key (`rowKey`) */
export type MineRows = Record<string, MineCell[]>;

/** deep.js keyOf: GitHub URLs and owner/repo names meet on one key */
export const rowKey = (s: string) =>
  String(s || "")
    .trim()
    .replace(/^"|"$/g, "")
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();

export interface MineOn {
  /** A connected wallet: its balances show */
  account?: string | null;
  /** A loaded file: its targets and differences show */
  hasPredictions: boolean;
}

export const targetCell = (
  v: number | null | undefined,
  on: MineOn,
  label = "Your target",
  fmt: (v: number) => string = formatWeight,
): MineCell | null => (on.hasPredictions && typeof v === "number" ? { label, value: fmt(v), title: preciseValue(v) } : null);

export const diffCell = (
  v: number | null | undefined,
  on: MineOn,
  label = "Difference",
  fmt: (v: number) => string = formatSignedWeight,
): MineCell | null =>
  on.hasPredictions && typeof v === "number" && v !== 0
    ? { label, value: fmt(v), title: preciseValue(v), tone: v > 0 ? "pos" : "neg" }
    : null;

/** A holding: only one above zero, so a row the wallet holds nothing of gets no "You" line */
export const balanceCell = (b: bigint | null | undefined, on: MineOn, label = "Balance"): MineCell | null =>
  on.account && typeof b === "bigint" && b > 0n
    ? { label, value: formatTokenAmount(b, DECIMALS), title: preciseTokenAmount(b, DECIMALS), held: true }
    : null;

/**
 * Rows of the reader's figures, or null when there is nothing of theirs to show (no wallet and no
 * file): then the ranking keeps its plain rows.
 */
export function mineRows<T>(
  rows: readonly T[] | undefined,
  on: MineOn,
  key: (r: T) => string,
  cells: (r: T) => Array<MineCell | null>,
): MineRows | null {
  if (!rows || (!on.account && !on.hasPredictions)) return null;
  const out: MineRows = {};
  for (const r of rows) {
    const c = cells(r).filter((x): x is MineCell => x !== null);
    if (c.length) out[rowKey(key(r))] = c;
  }
  return out;
}

/**
 * How far the holdings among those rows can be trusted: a wallet whose balances are on their way, or
 * could not be read, must never look like one that holds nothing. "off" without a connected wallet,
 * "none" with one that has no trade wallet yet.
 */
export type HoldingsState = "off" | "none" | "loading" | "failed" | "read";

/** `balances`: the page's own, one per outcome of its rows; undefined where none was read */
export function holdingsState(
  wallet: { isConnected: boolean; tradeExecutor?: string; hasNoTradeWallet: boolean; isCheckingExecutor: boolean },
  isLoading: boolean,
  balances: ReadonlyArray<bigint | undefined> | undefined,
): HoldingsState {
  if (!wallet.isConnected) return "off";
  if (wallet.hasNoTradeWallet) return "none";
  if (balances?.length && wallet.tradeExecutor && balances.every((b) => typeof b === "bigint")) return "read";
  return isLoading || wallet.isCheckingExecutor ? "loading" : "failed";
}

/** Hands the panel's rows to the contest page; cleared when the panel goes away */
export function usePublishMine(rows: MineRows | null, holdings: HoldingsState = "off") {
  const { publishMine } = useContest();
  useEffect(() => {
    publishMine?.(rows, holdings);
  }, [publishMine, rows, holdings]);
  useEffect(() => () => publishMine?.(null), [publishMine]);
}
