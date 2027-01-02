/**
 * The kinds of item page. A kind names the page's sections and its key facts; a contest picks one in
 * ./contests.ts.
 */
export interface ItemKind {
  /** The two sides */
  for: string;
  against: string;
  swing: string;
  /** The heading of the last section. `asked` is the amount asked for, already written out. */
  parts: (asked?: string) => string;
  /** The parts are amounts that add up to what was asked for, not a list of projects */
  partsAreAmounts: boolean;
  /** The strip under the name, in this order. Every item of the kind has all of them. */
  facts: readonly { key: string; label: string; form?: { is: RegExp; like: string } }[];
  /** The badge while people can still decide */
  open: string;
  /** What the price stands for, after the number */
  price: { open: string; ended: string };
  /** The market's own result, from its payout as a share of 1 */
  result: (share: number) => string;
}

const MONTH = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";

const percent = (share: number) => `${Number((share * 100).toFixed(1))}%`;

export const ITEM_KINDS = {
  /** A proposal that voters approve or reject, for an amount of money */
  grants: {
    for: "The case for",
    against: "The case against",
    swing: "What could change voters' minds",
    parts: (asked) => (asked ? `What the ${asked} is for` : "What the money is for"),
    partsAreAmounts: true,
    facts: [
      { key: "workDone", label: "For work done", form: { is: new RegExp(`^(${MONTH}( 20\\d\\d)? to )?${MONTH} 20\\d\\d$|^None yet, for 20\\d\\d$`), like: '"Sep to Nov 2026" or "Nov 2026"' } },
      { key: "otherGrants", label: "Other grants for this work" },
      { key: "replies", label: "Replies on the forum", form: { is: /^(None|\d+ from (one person|\d+ people))$/, like: '"None" or "5 from 3 people"' } },
    ],
    open: "Voting open",
    price: { open: "chance it's approved", ended: "chance of approval" },
    result: (share) => (share > 0.5 ? "Approved" : "Not approved"),
  },
  /** A repository that a jury scores from 0 to 1: how much of it is its own work */
  originality: {
    for: "Mostly its own work",
    against: "Leans on other projects",
    swing: "What could move the score",
    parts: () => "What it builds on",
    partsAreAmounts: false,
    facts: [
      { key: "lastScore", label: "Jury's score last round", form: { is: /^(\d{1,3}(\.\d)?%|Not scored)$/, like: '"70%" or "Not scored"' } },
      { key: "started", label: "First commit", form: { is: /^(January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d$/, like: '"June 2020"' } },
      { key: "language", label: "Written in" },
      { key: "packages", label: "Packages it needs" },
    ],
    open: "Live",
    price: { open: "its own work", ended: "its own work" },
    result: (share) => `${percent(share)} its own work`,
  },
} as const satisfies Record<string, ItemKind>;

export type ItemKindId = keyof typeof ITEM_KINDS;
