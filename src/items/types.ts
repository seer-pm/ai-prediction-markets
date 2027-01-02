/**
 * What one item page says: a file per item, `content/<contest>/<item>.json`. The steps for writing one are
 * in content/README.md, the rules a file must meet in ./validate.ts.
 *
 * Never a price, a status or a result of the market in here: the page reads those live.
 */

/** A source's own short name within the file */
export type SourceId = string;

export interface Source {
  title: string;
  url: string;
  /** The day it was read: "2027-01-02" */
  read: string;
}

/** A statement with the sources it can be checked in */
export interface Claim {
  text: string;
  sources: SourceId[];
}

export interface Fact {
  value: string;
  sources: SourceId[];
}

/** One line of "Where the $40,000 goes" (with `usd`) or of "What it builds on" (with `note`) */
export interface Part {
  label: string;
  usd?: number;
  note?: string;
  sources: SourceId[];
}

export interface ItemContent {
  /** The item's name exactly as the contest lists it */
  item: string;
  /** One line under the name: what it is */
  summary: Claim;
  sources: Record<SourceId, Source>;
  /** The strip of key facts, under the keys its kind names (./kinds.ts) */
  facts: Record<string, Fact>;
  for: Claim[];
  against: Claim[];
  /** What the outcome could still turn on. Shown only while the contest is open. */
  swing?: Claim;
  parts: Part[];
  /**
   * Grants only, in a sentence: how the amount was reached where the application gives no split (`parts` is then
   * empty), or why its own lines don't add up to what it asked for.
   */
  partsNote?: Claim;
  /** Once a vote is over: what was decided, from its official announcement */
  decision?: { title: string; approved: boolean } & Claim;
}
