/**
 * What each contest asks, in one line, and what an agent's file gives per outcome.
 *
 * Shown on the contests index and at the top of each workspace. The wording follows each panel's
 * own chart and upload copy (the `title` / `description` props in `components/tabs/*`), so the
 * index never promises something the panel does not do. A contest with no entry still renders,
 * with no question line.
 */
export interface ContestCopy {
  question: string;
  /** "one row per repository: the share of it that is original work" */
  predicts: string;
  /** Short noun for the outcomes, used in counts and copy: "repositories", "proposals". */
  outcomes: string;
}

export const CONTEST_COPY: Record<string, ContestCopy> = {
  round3: {
    question:
      "How much of each repository is its own original work, and how much do its dependencies carry?",
    predicts: "One row per repository: the share of it that is original work, from 0 to 1.",
    outcomes: "repositories",
  },
  "zcash-q4": {
    question: "Which proposals on Zcash's Q4 2026 grants ballot will be approved?",
    predicts: "One row per proposal: the probability it is approved, from 0 to 1.",
    outcomes: "proposals",
  },
  "zcash-nu7": {
    question: "How will Zcash coinholders answer the five questions on the NU7 ballot?",
    predicts: "One row per answer: its probability, from 0 to 1.",
    outcomes: "outcomes",
  },
  zcash: {
    question: "Which proposals on Zcash's Q3 2026 grants ballot will be approved?",
    predicts: "One row per proposal: the probability it is approved, from 0 to 1.",
    outcomes: "proposals",
  },
  octant: {
    question: "What share of the Octant funding round will each project receive?",
    predicts: "One row per project: its predicted funding share.",
    outcomes: "projects",
  },
  "round2-l2": {
    question: "How much of each repository's value do its dependencies carry, one by one?",
    predicts: "One row per dependency: its predicted weight within its repository.",
    outcomes: "dependencies",
  },
  "round2-l1": {
    question: "How much does each repository matter to the Ethereum ecosystem?",
    predicts: "One row per repository: its predicted weight.",
    outcomes: "repositories",
  },
  round2: {
    question: "How much of each repository is its own original work?",
    predicts: "One row per repository: the share of it that is original work, from 0 to 1.",
    outcomes: "repositories",
  },
  round1: {
    question: "How much did each repository contribute to Ethereum?",
    predicts: "Settled: the final weights are in the table.",
    outcomes: "repositories",
  },
};
