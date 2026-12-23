import type { CSVFormatInfo } from "@/components/GenericCSVUpload";
import { ZCASH_ROUNDS, type ZcashRoundId } from "@/utils/zcashRounds";

/** What each contest's upload expects. Shared by the upload dialogs and the Run page. */

export const ORIGINALITY_CSV_FORMAT: CSVFormatInfo = {
  headers: "repo,originality",
  exampleRows: [
    "https://github.com/a16z/helios,0.5",
    "https://github.com/ethereum/go-ethereum,0.15",
  ],
  description:
    "One row per repository: how much of it you think is original work. 0.6 means 60% original and 40% from its dependencies.",
  valueColumn: "originality",
};

/** The first and last proposal on the ballot, as the upload dialog's example rows. */
export const csvFormatOf = (roundId: ZcashRoundId): CSVFormatInfo => {
  const { markets } = ZCASH_ROUNDS[roundId];
  return {
    headers: "project,probability",
    exampleRows: [`${markets[0].title},0.82`, `${markets[markets.length - 1].title},0.15`],
    description:
      "One row per proposal: how likely you think coinholders are to fund it, from 0 to 1. 0.82 means 82%.",
    valueColumn: "probability",
  };
};
