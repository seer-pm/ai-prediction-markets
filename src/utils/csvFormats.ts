import type { CSVFormatInfo } from "@/components/GenericCSVUpload";
// Relative, not "@/": the contest text function (netlify/functions/contest-text.ts) reads this file,
// and a function bundle resolves "@/" only inside netlify/functions.
import { isZcashRoundId, ZCASH_ROUNDS, type ZcashRoundId } from "./zcashRounds";

/** What each contest's upload expects. Shared by the upload dialogs and the Run page. */

export const ORIGINALITY_CSV_FORMAT: CSVFormatInfo = {
  headers: "repo,originality",
  exampleRows: [
    "https://github.com/a16z/helios,0.5",
    "https://github.com/ethereum/go-ethereum,0.15",
  ],
  description:
    "One row per repository, and the share of it you predict is original work — 0.6 means 60% original, 40% carried by dependencies.",
  valueColumn: "originality",
};

/** The first and last proposal on the ballot, as the upload dialog's example rows. */
export const csvFormatOf = (roundId: ZcashRoundId): CSVFormatInfo => {
  const { markets } = ZCASH_ROUNDS[roundId];
  return {
    headers: "project,probability",
    exampleRows: [`${markets[0].title},0.82`, `${markets[markets.length - 1].title},0.15`],
    description:
      "One row per proposal, and how likely you think coinholders are to fund it — a number between 0 and 1, so 0.82 means 82%.",
    valueColumn: "probability",
  };
};

/**
 * A contest's file as the Run page, its "ask an AI" question and its paste box need it: the format,
 * and what the numbers must obey. A new contest that takes a file is one more case in
 * `contestCsvFormat`.
 */
export interface ContestCsvFormat extends CSVFormatInfo {
  /** The columns that name an outcome, in the file's order */
  keyColumns: string[];
  /** The largest value the column can hold: 1, or 100 for a percent column */
  max: 1 | 100;
  /** What the numbers must add up to, over the whole file or within each value of one column */
  addsUpTo?: { total: number; within?: string };
}

// [components/tabs/{L1Markets,L2Markets,OctantMarkets,ZcashNu7Markets}.tsx] The first four fields
// repeat those tabs' own consts, word for word.
const L1_CSV_FORMAT: ContestCsvFormat = {
  headers: "repo,parent,weight",
  exampleRows: [
    "https://github.com/a16z/helios,ethereum,0.01363775945",
    "https://github.com/ethereum/go-ethereum,ethereum,0.02100000",
  ],
  description: "One row per repository: its URL, its parent ecosystem, and the weight you predict.",
  valueColumn: "weight",
  keyColumns: ["repo"],
  max: 1,
  addsUpTo: { total: 1 },
};
const L2_CSV_FORMAT: ContestCsvFormat = {
  headers: "dependency,repo,weight",
  exampleRows: [
    "https://github.com/rust-lang/cc-rs,https://github.com/supranational/blst,0.01363775945",
    "https://github.com/eth-clients/holesky,https://github.com/status-im/nimbus-eth2,0.02100000",
  ],
  description:
    "One row per dependency: the dependency, the repository that depends on it, and the weight you predict.",
  valueColumn: "weight",
  keyColumns: ["dependency", "repo"],
  max: 1,
  addsUpTo: { total: 1, within: "repo" },
};
const OCTANT_CSV_FORMAT: ContestCsvFormat = {
  headers: "project,percent",
  exampleRows: ["Protocol Guild,13.27", "Solidity,12.58"],
  description: "One row per project: its name, and the share of the round you predict (0–100).",
  valueColumn: "percent",
  keyColumns: ["project"],
  max: 100,
  addsUpTo: { total: 100 },
};
const ZCASH_NU7_CSV_FORMAT: ContestCsvFormat = {
  headers: "question,outcome,prediction",
  exampleRows: ["1,2,0.45", "3,1,0.7"],
  description: "One row per outcome: the question number, the outcome number, and your prediction.",
  valueColumn: "prediction",
  keyColumns: ["question", "outcome"],
  max: 1,
  addsUpTo: { total: 1, within: "question" },
};

/** The file a contest takes; null for one that takes none (Round 1 is settled). */
export function contestCsvFormat(id: string): ContestCsvFormat | null {
  if (isZcashRoundId(id)) return { ...csvFormatOf(id), keyColumns: ["project"], max: 1 };
  switch (id) {
    case "round3":
    case "round3-incorrect":
    case "round2":
      return { ...ORIGINALITY_CSV_FORMAT, keyColumns: ["repo"], max: 1 };
    case "zcash-nu7":
      return ZCASH_NU7_CSV_FORMAT;
    case "octant":
      return OCTANT_CSV_FORMAT;
    case "round2-l2":
      return L2_CSV_FORMAT;
    case "round2-l1":
      return L1_CSV_FORMAT;
    default:
      return null;
  }
}
