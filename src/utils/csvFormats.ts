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
