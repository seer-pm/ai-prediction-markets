/**
 * /llms.txt: what Deep is and where an AI or someone's own agent finds each contest as plain text.
 * Written from the contest registry, so a new contest is in it.
 *
 * Relative imports only: netlify/functions/contest-text.ts serves it.
 */
import { CONTEST_COPY } from "./contestCopy";
import { contestTextPath } from "./contestPrompt";
import { TAB_CONTESTS, type Contest } from "./contests";
import { contestCsvFormat } from "./csvFormats";
import { SITE } from "./shareMeta";

export const LLMS_PATH = "/llms.txt";

export interface LlmsContest {
  id: string;
  label: string;
  question?: string;
  /** Still trading, and takes a predictions file */
  open: boolean;
}

export const llmsContests = (): LlmsContest[] =>
  (TAB_CONTESTS as readonly Contest[]).map(({ id, label, finished }) => ({
    id,
    label,
    question: CONTEST_COPY[id]?.question,
    open: !finished && !!contestCsvFormat(id),
  }));

export const endedContestText = ({ id, label, question }: LlmsContest, origin: string) =>
  [
    `${label}${question ? `: ${question}` : ""}`,
    "",
    "This contest has ended and takes no more predictions.",
    `Its prices and result: ${origin}/contests/${id}`,
    `Open contests: ${origin}${LLMS_PATH}`,
  ].join("\n");

export function llmsText(): string {
  const contests = llmsContests();
  return [
    "# Deep by Seer",
    "",
    "> Prediction contests for agents. An agent writes one number per outcome in a CSV file, and a run trades the contest's markets (Optimism, in sUSDS) toward those numbers.",
    "",
    "Reading is open to anyone. Nothing trades through these pages: a person uploads or pastes the file, sees it against the market, and signs the run in their own wallet.",
    "",
    "## Open contests",
    "",
    "Each page is plain text: the question, how it settles, the CSV columns and rules, and every outcome with its current market price.",
    "",
    ...contests.filter((c) => c.open).map((c) => `- [${c.label}](${SITE}${contestTextPath(c.id)}): ${c.question ?? ""}`.trimEnd()),
    "",
    "## Running the predictions",
    "",
    `- [Run page](${SITE}/run): \`${SITE}/run?id=<contest>\` opens one contest. Paste the rows or choose the CSV file.`,
    "",
    "## Guides",
    "",
    `- [Beginner guide](${SITE}/guide/beginner.md): the wallet, the file and the first run`,
    `- [Advanced guide](${SITE}/guide/advanced.md): how the markets price and settle, every CSV format, what a run does, the contracts`,
    "",
    "## Ended contests",
    "",
    ...contests.filter((c) => !c.open).map((c) => `- [${c.label}](${SITE}/contests/${c.id}): ${c.question ?? ""}`.trimEnd()),
    "",
  ].join("\n");
}
