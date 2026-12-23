import { L2Row, OctantRow, OriginalityRow, PredictionRow, ZcashNu7Row, ZcashRow } from "@/types";
import { getZcashRoundMarketByTitle, ZCASH_ROUNDS, type ZcashRoundId } from "@/utils/zcashRounds";
import { ZCASH_NU7_MARKETS } from "@/utils/zcashNu7Markets";
import { repoKey } from "@/utils/repoNames";

/**
 * The cells of one data row, padded to the header's width.
 *
 * A predictions file may be partial: a row left out of the file means "no view" on that entry, and
 * so does a row that is present with its value cell cleared. The second spelling is the one a
 * spreadsheet produces — take **Export market view**, delete the numbers you have no opinion on, and
 * you get `3,1,` back. Deleting the last value by hand takes its comma with it too, so a row shorter
 * than the header is padded rather than called a shape error. A row *wider* than the header is still
 * a real mistake and still throws.
 */
const rowCells = (line: string, columnCount: number, rowNumber: number): string[] => {
  const values = splitCsvLine(line).map((v) => v.trim());

  if (values.length > columnCount) {
    throw new Error(`Row ${rowNumber}: Expected ${columnCount} columns, found ${values.length}`);
  }

  while (values.length < columnCount) values.push("");

  return values;
};

/**
 * One CSV line into its cells, honouring double quotes: `"a, b",0.5` is two cells, and `""`
 * inside quotes is one quote. `downloadCsv` quotes any value with a comma, and Zcash Round 2 has
 * proposal titles with commas in them, so an exported file has to read back in.
 */
export const splitCsvLine = (line: string): string[] => {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === ",") {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells;
};

export const parseCSV = (csvText: string): PredictionRow[] => {
  const lines = csvText.trim().split("\n");

  if (lines.length < 2) {
    throw new Error("CSV must have at least a header row and one data row");
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());

  // Check for required columns
  if (headers.length !== 3) {
    throw new Error("CSV must have exactly 3 columns: repo, parent, weight");
  }

  if (!headers.includes("repo") || !headers.includes("parent") || !headers.includes("weight")) {
    throw new Error("CSV must have columns: repo, parent, weight");
  }

  const seenRepos = new Set<string>();
  const results: PredictionRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // Skip empty lines

    const values = rowCells(line, 3, i + 1);

    const repo = values[0];
    const parent = values[1];
    const weightStr = values[2];

    // A cleared weight is how you say "no view on this repo" without deleting the row.
    if (!weightStr) continue;

    if (!repo || !parent) {
      throw new Error(
        `Row ${i + 1}: Missing repo or parent. Leave the weight blank to skip a row — a row that has a weight needs both.`,
      );
    }

    // Check for duplicate repo
    if (seenRepos.has(repo)) {
      throw new Error(`Row ${i + 1}: Duplicate repository "${repo}"`);
    }
    seenRepos.add(repo);

    // Validate weight
    const weight = parseFloat(weightStr);
    if (isNaN(weight)) {
      throw new Error(`Row ${i + 1}: Weight "${weightStr}" is not a valid number`);
    }

    if (weight < 0) {
      throw new Error(`Row ${i + 1}: Weight cannot be negative`);
    }

    results.push({
      repo,
      parent,
      weight,
    });
  }

  if (results.length === 0) {
    throw new Error("CSV contains no predictions — every row was blank or left out.");
  }

  return results;
};

export const parseOriginalityCSV = (csvText: string): OriginalityRow[] => {
  const lines = csvText.trim().split("\n");

  if (lines.length < 2) {
    throw new Error("CSV must have at least a header row and one data row");
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());

  // Check for required columns
  if (headers.length !== 2) {
    throw new Error("CSV must have exactly 2 columns: repo, originality");
  }

  if (!headers.includes("repo") || !headers.includes("originality")) {
    throw new Error("CSV must have columns: repo, originality");
  }

  const seenRepos = new Set<string>();
  const results: OriginalityRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // Skip empty lines

    const values = rowCells(line, 2, i + 1);

    const repo = values[0];
    const originalityStr = values[1];

    // A cleared originality is how you say "no view on this repo" without deleting the row.
    if (!originalityStr) continue;

    if (!repo) {
      throw new Error(`Row ${i + 1}: Missing repo. Leave the originality blank to skip a row.`);
    }

    // Check for duplicate repo, also one written another way
    if (seenRepos.has(repoKey(repo))) {
      throw new Error(`Row ${i + 1}: Duplicate repository "${repo}"`);
    }
    seenRepos.add(repoKey(repo));

    // Validate originality
    const originality = parseFloat(originalityStr);
    if (isNaN(originality)) {
      throw new Error(`Row ${i + 1}: Originality "${originalityStr}" is not a valid number`);
    }

    if (originality < 0 || originality > 1) {
      throw new Error(`Row ${i + 1}: Originality must be between 0 and 1`);
    }

    results.push({
      repo,
      originality,
    });
  }

  if (results.length === 0) {
    throw new Error("CSV contains no predictions — every row was blank or left out.");
  }

  return results;
};

export const parseOctantCSV = (csvText: string): OctantRow[] => {
  const lines = csvText.trim().split("\n");

  if (lines.length < 2) {
    throw new Error("CSV must have at least a header row and one data row");
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());

  // Check for required columns
  if (headers.length !== 2) {
    throw new Error("CSV must have exactly 2 columns: project, percent");
  }

  if (!headers.includes("project") || !headers.includes("percent")) {
    throw new Error("CSV must have columns: project, percent");
  }

  const seenProjects = new Set<string>();
  const results: OctantRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // Skip empty lines

    const values = rowCells(line, 2, i + 1);

    const project = values[0];
    const percentStr = values[1];

    // A cleared percent is how you say "no view on this project" without deleting the row.
    if (!percentStr) continue;

    if (!project) {
      throw new Error(`Row ${i + 1}: Missing project. Leave the percent blank to skip a row.`);
    }

    // Check for duplicate project
    if (seenProjects.has(project)) {
      throw new Error(`Row ${i + 1}: Duplicate project "${project}"`);
    }
    seenProjects.add(project);

    // Validate percent (0-100 in the CSV; stored internally as a 0-1 fraction)
    const percent = parseFloat(percentStr);
    if (isNaN(percent)) {
      throw new Error(`Row ${i + 1}: Percent "${percentStr}" is not a valid number`);
    }

    if (percent < 0) {
      throw new Error(`Row ${i + 1}: Percent cannot be negative`);
    }

    results.push({
      project,
      weight: percent / 100,
    });
  }

  if (results.length === 0) {
    throw new Error("CSV contains no predictions — every row was blank or left out.");
  }

  return results;
};

export const parseL2CSV = (csvText: string): L2Row[] => {
  const lines = csvText.trim().split("\n");

  if (lines.length < 2) {
    throw new Error("CSV must have at least a header row and one data row");
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());

  // Check for required columns
  if (headers.length !== 3) {
    throw new Error("CSV must have exactly 3 columns: dependency, repo, weight");
  }

  if (!headers.includes("dependency") || !headers.includes("repo") || !headers.includes("weight")) {
    throw new Error("CSV must have columns: dependency, repo, weight");
  }

  const seenDependenciesByRepos = new Set<string>();
  const results: L2Row[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // Skip empty lines

    const [dependency, repo, weightStr] = rowCells(line, 3, i + 1);

    // A cleared weight is how you say "no view on this pair" without deleting the row.
    if (!weightStr) continue;

    if (!dependency || !repo) {
      throw new Error(
        `Row ${i + 1}: Missing dependency or repo. Leave the weight blank to skip a row — a row that has a weight needs both.`,
      );
    }

    // Check for duplicate dependency + repo
    const dependencyByRepo = `${dependency}-${repo}`;
    if (seenDependenciesByRepos.has(dependencyByRepo)) {
      throw new Error(`Row ${i + 1}: Duplicate dependency "${dependency}" of repo "${repo}"`);
    }
    seenDependenciesByRepos.add(dependencyByRepo);

    // Validate weight
    const weight = parseFloat(weightStr);
    if (isNaN(weight)) {
      throw new Error(`Row ${i + 1}: Weight "${weightStr}" is not a valid number`);
    }

    if (weight < 0) {
      throw new Error(`Row ${i + 1}: Weight cannot be negative`);
    }

    results.push({
      dependency,
      repo,
      weight,
    });
  }

  if (results.length === 0) {
    throw new Error("CSV contains no predictions — every row was blank or left out.");
  }

  return results;
};

/**
 * The yes/no spellings this file used to accept. Kept only to recognise a stale file and say so
 * plainly, rather than failing it with "not a valid number".
 */
const LEGACY_YES_NO_VALUES = new Set([
  "yes",
  "y",
  "true",
  "approve",
  "approved",
  "no",
  "n",
  "false",
  "reject",
  "rejected",
]);

/**
 * Zcash predictions: one row per proposal, and how likely you think coinholders are to approve it.
 *
 * A probability in [0, 1] rather than a yes/no call — the number *is* the price each pool is aimed
 * at, so 0.82 says "82% likely" and lands the YES pool there. Rows may be left out entirely, or
 * left in with the probability cleared — either way that proposal gets no prediction and is never
 * traded, which is how you say "no view" without inventing a number. A cleared cell is checked
 * before the title is, so skipping a proposal never requires spelling it right.
 *
 * The project name is validated against the round's ballot (`ZCASH_ROUNDS`) rather than being matched
 * loosely later — a typo here would otherwise surface as a silently untraded row.
 */
export const parseZcashCSV = (csvText: string, roundId: ZcashRoundId = "zcash"): ZcashRow[] => {
  const lines = csvText.trim().split("\n");

  if (lines.length < 2) {
    throw new Error("CSV must have at least a header row and one data row");
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());

  if (headers.length !== 2) {
    throw new Error("CSV must have exactly 2 columns: project, probability");
  }

  if (!headers.includes("project") || !headers.includes("probability")) {
    throw new Error("CSV must have columns: project, probability");
  }

  const seenProjects = new Set<string>();
  const results: ZcashRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // Skip empty lines

    const values = rowCells(line, 2, i + 1);

    const project = values[0];
    const probabilityStr = values[1];

    // A cleared probability is how you say "no view on this proposal" without deleting the row.
    // Checked before the ballot lookup below, so a skipped row is not held to the exact title.
    if (!probabilityStr) continue;

    if (!project) {
      throw new Error(`Row ${i + 1}: Missing project. Leave the probability blank to skip a row.`);
    }

    const market = getZcashRoundMarketByTitle(roundId, project);
    if (!market) {
      throw new Error(
        `Row ${i + 1}: "${project}" is not a proposal in the ${ZCASH_ROUNDS[roundId].poll} ballot. Download the sample CSV for the exact titles.`,
      );
    }

    // Key on the canonical title so casing and stray whitespace in the file cannot split one
    // proposal across two rows.
    if (seenProjects.has(market.title)) {
      throw new Error(`Row ${i + 1}: Duplicate project "${project}"`);
    }
    seenProjects.add(market.title);

    // A file from the old format would otherwise fail as "not a valid number", which says nothing
    // about what changed.
    if (LEGACY_YES_NO_VALUES.has(probabilityStr.toLowerCase())) {
      throw new Error(
        `Row ${i + 1}: this file uses the old yes/no format. Give a probability between 0 and 1 instead — 0.82 means you think the grant is 82% likely to be approved.`,
      );
    }

    const probability = parseFloat(probabilityStr);
    if (isNaN(probability)) {
      throw new Error(`Row ${i + 1}: Probability "${probabilityStr}" is not a valid number`);
    }

    if (probability < 0 || probability > 1) {
      throw new Error(
        `Row ${i + 1}: Probability must be between 0 and 1 — write 82% as 0.82, not 82`,
      );
    }

    results.push({
      project: market.title,
      probability,
    });
  }

  if (results.length === 0) {
    throw new Error("CSV contains no predictions — every row was blank or left out.");
  }

  return results;
};

/**
 * Zcash NU7 predictions: `question,outcome,prediction`, one row per outcome you have a view on.
 *
 * The only categorical contest here, so a row names both the ballot question (1-5, matching
 * `ZcashNu7Market.id`) and which outcome within it (1-based over the *substantive* outcomes, Invalid
 * excluded). The prediction is the absolute price that one outcome should trade at, in [0, 1] — not
 * a share of the question. Each NU7 outcome has its own pool, so nothing here is normalised and
 * targets within a question need not sum to 1.
 *
 * Rows may be left out at both levels: an omitted question and an omitted outcome both mean "no
 * view", and neither is ever traded. A row present with its `prediction` cleared says the same
 * thing — that is what you get from **Export market view** once you delete the numbers you have no
 * opinion on, so it must not be an error. Same convention as `parseZcashCSV` above.
 *
 * Two deliberate departures from the parsers above:
 *
 * 1. Columns are resolved by **header index**, not position. The others check `includes(...)` and
 *    then read `values[0]`, which silently mis-reads a file whose columns were reordered. With three
 *    purely numeric columns that failure is invisible, and it would trade the wrong outcome at the
 *    wrong price.
 * 2. There is **no upper bound on `outcome`** and **no sum check**. Outcome strings live on chain and
 *    arrive from MarketView at runtime — `@/utils/zcashNu7Markets` deliberately carries no outcome
 *    list, so this parser cannot know that Q4 has only three substantive outcomes. `4,5,0.3` parses
 *    cleanly here and `useProcessZcashNu7Predictions` reports it as an ignored row. A question whose
 *    targets sum above 1 is accepted outright; the card shows that sum beside the market's own.
 */
export const parseZcashNu7CSV = (csvText: string): ZcashNu7Row[] => {
  const lines = csvText.trim().split("\n");

  if (lines.length < 2) {
    throw new Error("CSV must have at least a header row and one data row");
  }

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());

  if (headers.length !== 3) {
    throw new Error("CSV must have exactly 3 columns: question, outcome, prediction");
  }

  const questionIndex = headers.indexOf("question");
  const outcomeIndex = headers.indexOf("outcome");
  const predictionIndex = headers.indexOf("prediction");

  if (questionIndex === -1 || outcomeIndex === -1 || predictionIndex === -1) {
    throw new Error("CSV must have columns: question, outcome, prediction");
  }

  const questionCount = ZCASH_NU7_MARKETS.length;
  const seenCells = new Set<string>();
  const results: ZcashNu7Row[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue; // Skip empty lines

    const values = rowCells(line, 3, i + 1);

    const questionStr = values[questionIndex];
    const outcomeStr = values[outcomeIndex];
    const predictionStr = values[predictionIndex];

    // A cleared prediction is how you say "no view on this outcome" without deleting the row —
    // exactly what **Export market view** plus a spreadsheet gives you. Checked before the ballot
    // lookups below, so a skipped row is never held to a question or outcome number.
    if (!predictionStr) continue;

    if (!questionStr || !outcomeStr) {
      throw new Error(
        `Row ${i + 1}: Missing question or outcome. Leave the prediction blank to skip a row — a row that has a prediction needs both.`,
      );
    }

    // "Q1" is what the card header prints, so a user typing what they see is not punished.
    const question = Number(questionStr.replace(/^q/i, ""));
    if (!Number.isInteger(question) || question < 1) {
      throw new Error(`Row ${i + 1}: Question "${questionStr}" is not a valid ballot number`);
    }
    if (!ZCASH_NU7_MARKETS.some((market) => market.id === question)) {
      throw new Error(
        `Row ${i + 1}: There is no question ${question} on the NU7 ballot — it has ${questionCount} questions, numbered 1 to ${questionCount}.`,
      );
    }

    const outcome = Number(outcomeStr);
    if (!Number.isInteger(outcome) || outcome < 1) {
      throw new Error(
        `Row ${i + 1}: Outcome "${outcomeStr}" must be a whole number of 1 or more. Outcomes are numbered from 1 in the order they appear on the market card; Invalid is not numbered.`,
      );
    }

    const cell = `${question}-${outcome}`;
    if (seenCells.has(cell)) {
      throw new Error(
        `Row ${i + 1}: Duplicate prediction for question ${question}, outcome ${outcome}`,
      );
    }
    seenCells.add(cell);

    const prediction = parseFloat(predictionStr);
    if (isNaN(prediction)) {
      throw new Error(`Row ${i + 1}: Prediction "${predictionStr}" is not a valid number`);
    }

    if (prediction < 0 || prediction > 1) {
      throw new Error(
        `Row ${i + 1}: Prediction must be between 0 and 1 — write 30% as 0.3, not 30`,
      );
    }

    results.push({ question, outcome, prediction });
  }

  if (results.length === 0) {
    throw new Error("CSV contains no predictions — every row was blank or left out.");
  }

  return results;
};
