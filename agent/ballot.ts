import {
  ORIGINALITY_R3_V3_MARKETS,
  ORIGINALITY_R3_V3_MIDDLE_MARKETS,
  ORIGINALITY_R3_V3_PARENT_INVALID_TOKEN,
  ORIGINALITY_R3_V3_PARENT_MARKET_ID,
} from "@/utils/originalityR3V3Markets";
import { getZcashRoundMarketByTitle, ZCASH_ROUNDS } from "@/utils/zcashRounds";
import type { Address } from "viem";
import type { AgentContest, BallotId } from "./contests";

/** What is on a contest's list, as this script has it built in. The chain is checked against it. */
export interface Ballot {
  entries: { title: string; address: Address; number: number }[];
  /** The two columns of its numbers file. */
  columns: [title: string, number: string];
  /** What one entry is called, and several. */
  noun: [one: string, many: string];
  find: (title: string) => { title: string; address: Address } | undefined;
}

const zcash = ZCASH_ROUNDS["zcash-q4"].markets.map(({ title, address, id }) => ({ title, address, number: id }));
const repositories = ORIGINALITY_R3_V3_MARKETS.map(({ repo, address }, i) => ({ title: repo, address, number: i + 1 }));
/** As the website reads them: the exact name, with or without the address of GitHub before it. */
const bare = (repo: string) => repo.replace("https://github.com/", "");

export const BALLOTS: Record<BallotId, Ballot> = {
  "zcash-q4": {
    entries: zcash,
    columns: ["project", "probability"],
    noun: ["proposal", "proposals"],
    find: (title) => getZcashRoundMarketByTitle("zcash-q4", title),
  },
  "originality-r3-v3": {
    entries: repositories,
    columns: ["repo", "originality"],
    noun: ["repository", "repositories"],
    find: (title) => repositories.find((entry) => entry.title === bare(title)),
  },
};

/** One repository of GitHub that is on the Round 3 list under two names, so with two markets. */
export const LISTED_TWICE = ["LFDT-web3j/web3j", "hyperledger-web3j/web3j"];

const low = (address: string) => address.toLowerCase() as Address;

/** A market that nobody trades: a token goes in, and one of each of its tokens comes out. */
export interface Splitter {
  id: Address;
  /** What people call it, and what they call what goes into it. */
  title: string;
  /** Its tokens in order, the last one Invalid. */
  tokens: Address[];
  names: string[];
}
export const BUNDLES = ["Bundle A", "Bundle B", "Bundle C"];
const TOP: Splitter = {
  id: low(ORIGINALITY_R3_V3_PARENT_MARKET_ID),
  title: BUNDLES.join(" + "),
  tokens: [...ORIGINALITY_R3_V3_MIDDLE_MARKETS.map((bundle) => bundle.collateralToken), ORIGINALITY_R3_V3_PARENT_INVALID_TOKEN].map(low),
  names: [...BUNDLES, "Invalid"],
};
const MIDDLES: Splitter[] = ORIGINALITY_R3_V3_MIDDLE_MARKETS.map((bundle, b) => ({
  id: low(bundle.marketId),
  title: BUNDLES[b],
  tokens: bundle.wrappedTokens.map(low),
  names: [
    ...ORIGINALITY_R3_V3_MARKETS.filter((market) => market.bundle === b)
      .sort((x, y) => x.slot - y.slot)
      .map(({ repo }) => repo),
    "Invalid",
  ],
}));

/** The two levels above the repositories of a nested contest. */
export const levelsOf = (contest: AgentContest) => (contest.shape === "nested-up-down" ? { top: TOP, bundles: MIDDLES } : undefined);

/** The token a market is paid in, for every market of a nested contest: a token of the one above it. */
const PAID_IN = new Map<string, Address>([
  ...MIDDLES.map(({ id }, b): [string, Address] => [id, TOP.tokens[b]]),
  ...ORIGINALITY_R3_V3_MARKETS.map(({ address, bundle, slot }): [string, Address] => [low(address), MIDDLES[bundle].tokens[slot]]),
]);
/** From the built-in list, never from a plan file. */
export const moneyOf = (contest: AgentContest, market: string): Address =>
  (contest.shape === "nested-up-down" ? PAID_IN.get(market.toLowerCase()) : undefined) ?? contest.collateral.address;
export const isSplitter = (contest: AgentContest, market: string) => {
  const levels = levelsOf(contest);
  return !!levels && [levels.top, ...levels.bundles].some(({ id }) => id === market.toLowerCase());
};
/** Which bundle a repository is in: 0, 1 or 2. */
export const bundleOf = (market: string) => ORIGINALITY_R3_V3_MARKETS.find(({ address }) => low(address) === market.toLowerCase())!.bundle;
