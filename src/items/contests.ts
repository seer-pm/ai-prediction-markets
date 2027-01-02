import { ORIGINALITY_R3_V3_MARKETS } from "../utils/originalityR3V3Markets";
import { ZCASH_Q4_MARKETS } from "../utils/zcashQ4Markets";
import { ITEM_KINDS, type ItemKind, type ItemKindId } from "./kinds";

/**
 * The contests whose items can have a page of their own. A new contest is an entry here, plus its files
 * in `content/<contest>/`; an item without a file has no page and no link (see content/README.md).
 *
 * The name, whether it has ended and its closing date come from the site's own lists, not from here.
 */
export interface ItemContest {
  kind: ItemKindId;
  /** Every item's name as the contest's ranking has it */
  items: readonly string[];
  /** What each item asks for, in dollars: a column of the ranking too */
  askedUsd?: Readonly<Record<string, number>>;
  /** Where people vote, and how. Shown only while voting is open. */
  howToVote?: string;
}

export const ITEM_CONTESTS: Readonly<Record<string, ItemContest>> = {
  round3: {
    kind: "originality",
    items: ORIGINALITY_R3_V3_MARKETS.map((market) => market.repo),
  },
  "zcash-q4": {
    kind: "grants",
    items: ZCASH_Q4_MARKETS.map((market) => market.title),
    askedUsd: Object.fromEntries(ZCASH_Q4_MARKETS.map((market) => [market.title, market.requestedUsd])),
    howToVote: "https://zecblock.com/governance",
  },
};

export const itemKind = (contest: ItemContest): ItemKind => ITEM_KINDS[contest.kind];

/** "$40,000" */
export const dollars = (usd: number): string => `$${usd.toLocaleString("en-US")}`;
