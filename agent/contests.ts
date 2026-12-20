import { CONTEST_FEE_TIER } from "@/utils/contestPools";
import type { ZcashRoundId } from "@/utils/zcashRounds";
import type { Address } from "viem";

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
  /** How the markets are built. Only "yes-no" is known today: independent Yes/No markets. */
  shape: string;
  /** The ballot, with the markets' addresses and names. */
  round: ZcashRoundId;
  /** When the thing predicted is decided: no trade is planned or sent from then on. */
  closes: string;
  closesSource: string;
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
];

/** Open on the website, but not something this script can trade. */
export const NOT_SUPPORTED: Record<string, string> = {
  round3:
    "Round 3 · Originality is not supported by this script yet. Its markets are nested (sUSDS is split through three levels and each repository trades in its own token). Use https://deep.seer.pm for it.",
};
