import { CONTEST_FEE_TIER } from "@/utils/contestPools";
import type { Address } from "viem";

/** The lists of questions built into the script (`ballot.ts`). */
export type BallotId = "zcash-q4" | "originality-r3-v3";

/**
 * The contests the script can take part in. Adding one is an entry here and nothing else, as long as
 * its chain is in `chains.ts` and its shape and pool type are ones the script knows; anything it does
 * not know it refuses by name.
 */
export interface AgentContest {
  /** The contest's id on deep.seer.pm. */
  id: string;
  title: string;
  question: string;
  chainId: number;
  collateral: { address: Address; symbol: string; decimals: number };
  /** Where the outcomes trade. Only "uniswap-v3" is known today. */
  pool: string;
  /**
   * The fee tier its pools were made in, in millionths. Uniswap allows one pool per pair and tier, so
   * this names each market's own pools; a pool in another tier sets no price here.
   */
  poolFee: number;
  /**
   * How the markets are built. Known today: "yes-no", independent Yes/No markets, and "nested-up-down",
   * Up/Down markets that are each paid in a token of their own, two levels below the collateral.
   */
  shape: string;
  /** The ballot, with the markets' addresses and names. */
  round: BallotId;
  /**
   * When the thing predicted is decided: no trade is planned or sent from then on. Left out where no
   * date is known; the contest then closes at the first posted answer, as every contest does.
   */
  closes?: string;
  closesSource?: string;
  /** The first block a position in it can exist, for reading the transfer history. */
  fromBlock: number;
  rules: string[];
}

export const CONTESTS: readonly AgentContest[] = [
  {
    id: "zcash-q4",
    title: "Zcash Grants Round 2 (Q4 2026)",
    question: "Which proposals on Zcash's Q4 2026 grants ballot will be approved?",
    chainId: 10,
    collateral: {
      address: "0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0",
      symbol: "sUSDS",
      decimals: 18,
    },
    pool: "uniswap-v3",
    poolFee: CONTEST_FEE_TIER,
    shape: "yes-no",
    round: "zcash-q4",
    closes: "2026-12-29T20:00:00Z",
    closesSource: "https://forum.zcashcommunity.com/t/58598",
    fromBlock: 160_069_412,
    rules: [
      "Each proposal is its own Yes/No market. Your number is the probability, from 0 to 1, that coinholders approve it.",
      "A Yes token pays 1 sUSDS if the proposal is approved, a No token pays 1 sUSDS if it is not. The other one pays nothing.",
      "If a question cannot be answered as asked, the market resolves as Invalid and the Invalid token pays instead.",
      "The answer comes from the coinholder poll, is posted on Reality.eth, and can be disputed before it is final.",
    ],
  },
  {
    id: "round3",
    title: "Round 3 · Originality",
    question: "How original will the jury find each of 98 open source repositories?",
    chainId: 10,
    collateral: {
      address: "0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0",
      symbol: "sUSDS",
      decimals: 18,
    },
    pool: "uniswap-v3",
    poolFee: CONTEST_FEE_TIER,
    shape: "nested-up-down",
    round: "originality-r3-v3",
    // No date is known. Add `closes` and `closesSource` here once there is one.
    fromBlock: 157_610_000,
    rules: [
      "Your number is the originality score you expect for a repository, from 0 to 1: 0.6 means 60 out of 100.",
      "The repositories are in three bundles. 1 sUSDS turns into one token of each bundle, and a bundle token into one token of each repository in it. A repository's token turns into one Up and one Down token of that repository, and those are what is traded.",
      "Not every repository will be evaluated. If N of them are, the token of each of those pays 1/N sUSDS, and the token of a repository that is not evaluated pays nothing, whatever your number was.",
      "Up and Down share what their repository's token pays: after a score of 60, Up gets 60% of it and Down 40%.",
      "If a question cannot be answered as asked, its market resolves as Invalid and the Invalid token pays instead.",
      "The answers are posted on Reality.eth and can be disputed before they are final.",
    ],
  },
];

/** Open on the website, but not something this script can trade. */
export const NOT_SUPPORTED: Record<string, string> = {};
