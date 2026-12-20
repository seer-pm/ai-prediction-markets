/**
 * The question someone without an agent takes to Claude or ChatGPT, and the links that open it there.
 *
 * Written from the contest's own data only: its copy (`contestCopy.ts`), its file format
 * (`csvFormats.ts`), and its outcomes and prices. So a new contest needs nothing here. Only public
 * contest data goes in: never a wallet, an address or a position.
 *
 * Relative imports only: the contest text function reads this file too.
 */
import type { FileOutcome } from "../infofi/live/types";
import { CONTEST_COPY } from "./contestCopy";
import { getContest } from "./contests";
import { contestCsvFormat, type ContestCsvFormat } from "./csvFormats";

export interface PromptContest {
  id: string;
  label: string;
  /** `CONTEST_COPY`: what it asks, what a row gives, what its outcomes are called, how it settles */
  question?: string;
  predicts?: string;
  outcomes?: string;
  settles?: string;
  csv: ContestCsvFormat;
  rows: FileOutcome[];
  /** ISO time the prices were read */
  readAt: string;
}

/** A contest as its question needs it; null for one that takes no file */
export function promptContest(id: string, rows: FileOutcome[], readAt: string): PromptContest | null {
  const contest = getContest(id);
  const csv = contestCsvFormat(id);
  return contest && csv ? { ...CONTEST_COPY[id], id, label: contest.label, csv, rows, readAt } : null;
}

/**
 * How every question starts. The paste box knows it by this line, so that someone who pastes the
 * question back instead of the answer does not get the market's prices as their own numbers.
 */
export const PROMPT_START = "Forecast for Deep (deep.seer.pm), a prediction contest.";

export const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** A short number, never in exponent form */
const short = (n: number) => String(Number(n >= 0.001 ? n.toPrecision(3) : n.toFixed(5)));

const when = (iso: string) =>
  `${new Date(iso).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} UTC`;

function numberRule({ csv }: PromptContest): string {
  const { addsUpTo } = csv;
  const range = `Each ${csv.valueColumn} is a plain number from 0 to ${csv.max}, no % sign.`;
  if (!addsUpTo) return `${range} They are separate and need not add up to ${csv.max}.`;
  const within = addsUpTo.within ? ` within each ${addsUpTo.within}` : "";
  return `${range} They must add up to ${addsUpTo.total}${within}.`;
}

/** Everything an AI needs to answer with a file this contest accepts */
export function contestPrompt(contest: PromptContest): string {
  const { csv, rows, outcomes = "outcomes" } = contest;
  const columns = csv.headers.split(",");
  const named = columns.filter((c) => c !== csv.valueColumn);
  const labelled = rows.some((r) => r.label);
  const list = rows.map((r) =>
    [
      ...named.map((c) => csvCell(r.cells[c] ?? "")),
      r.market === null ? "no price" : short(r.market),
      ...(labelled ? [csvCell(r.label ?? "")] : []),
    ].join(","),
  );
  return [
    PROMPT_START,
    "",
    `Contest: ${contest.label}`,
    ...(contest.question ? [`Question: ${contest.question}`] : []),
    ...(contest.predicts ? [contest.predicts] : []),
    ...(contest.settles ? [`Settles: ${contest.settles}`] : []),
    "",
    `Research the ${outcomes} on the web and give your own number for each. Market prices are only context: do not copy them.`,
    "",
    `Answer with only the CSV, in one code block: the header ${csv.headers}, then one row for each of the ${rows.length} ${outcomes} below. Copy ${named.join(" and ")} exactly, quotes included. ${numberRule(contest)} Leave no row out.`,
    "",
    `${[...named, "market price", ...(labelled ? ["meaning"] : [])].join(",")} (read ${when(contest.readAt)})`,
    ...list,
  ].join("\n");
}

/** The same contest in a few lines, for a link too short to hold it: the AI reads the rest there */
export function shortPrompt(contest: PromptContest, origin: string): string {
  const { csv, rows, outcomes = "outcomes" } = contest;
  return [
    PROMPT_START,
    "",
    `Contest: ${contest.label}. ${contest.question ?? ""}`.trim(),
    "",
    `First open ${origin}${contestTextPath(contest.id)} and read all of it: it has the rules, the exact names of the ${rows.length} ${outcomes} and the market prices. If you cannot open it, say so and stop. Do not guess the names.`,
    "",
    `Then research them on the web and answer with only the CSV, in one code block: the header ${csv.headers} and one row for each of the ${rows.length} ${outcomes}, with your own number, not the market's. ${numberRule(contest)}`,
  ].join("\n");
}

/** Where a contest's question is published as plain text (netlify/functions/contest-text.ts) */
export const contestTextPath = (id: string) => `/ai/${id}.txt`;

export interface Assistant {
  id: "claude" | "chatgpt";
  name: string;
  /** Opens a new chat with the text in its box. Neither sends it: the person does. */
  base: string;
  /** The longest address that is known to keep the whole text */
  maxUrl: number;
}

/**
 * Measured signed out, on 20 Dec 2026:
 * - claude.ai/new?q= survives the sign-in page up to about 5,500 characters of address; past that
 *   the text is dropped without a word. (Signed in was not tested; the desktop app documents 14,000.)
 * - chatgpt.com/?prompt= fills the box and held 40,000. Not `?q=`: that one sends by itself.
 */
export const ASSISTANTS: readonly Assistant[] = [
  { id: "claude", name: "Claude", base: "https://claude.ai/new?q=", maxUrl: 5_400 },
  { id: "chatgpt", name: "ChatGPT", base: "https://chatgpt.com/?prompt=", maxUrl: 16_000 },
];

export interface AssistantLink {
  href: string;
  /** False: the contest is too long for this assistant's link, which points it at the text page */
  whole: boolean;
}

export function assistantLink(assistant: Assistant, contest: PromptContest, origin: string): AssistantLink {
  const href = assistant.base + encodeURIComponent(contestPrompt(contest));
  if (href.length <= assistant.maxUrl) return { href, whole: true };
  return { href: assistant.base + encodeURIComponent(shortPrompt(contest, origin)), whole: false };
}
