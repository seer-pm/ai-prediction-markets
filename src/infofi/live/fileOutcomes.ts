/**
 * Every outcome a contest's predictions file can name, written the way the file names it, with the
 * market's number beside it. The "ask an AI" question lists them, and the paste box checks against
 * them, so a name in here is one the contest's own upload accepts.
 *
 * Relative imports only: the contest text function runs this file too.
 */
import { DEEP_CONTESTS, type Contest } from "../../utils/contests";
import { contestCsvFormat } from "../../utils/csvFormats";
import type { DeepRaw, FlatMarketResponse, OriginalityResponse, ZcashResponse } from "./sources";
import type { FileOutcome } from "./types";

const number = (p: number | null | undefined, unit = 1) =>
  typeof p === "number" && Number.isFinite(p) ? p * unit : null;
/** "Invalid", "Invalid result" and Round 2 · L1's "Other Invalid result": nobody predicts them */
const isInvalid = (name: string) => /^(other )?invalid/i.test(name.trim());
/** Round 2 · L1's bundle of the repositories outside the top list, which are rows of their own */
const isBundle = (name: string) => /^other repositories/i.test(name.trim());

const perRepo = (r: OriginalityResponse): FileOutcome[] =>
  Object.entries(r.marketsData).map(([repo, m]) => ({ cells: { repo }, market: number(m.upPrice) }));

const perProposal = (r: ZcashResponse): FileOutcome[] =>
  Object.entries(r.marketsData).map(([project, m]) => ({ cells: { project }, market: number(m.yesPrice) }));

const perProject = (r: FlatMarketResponse): FileOutcome[] =>
  Object.entries(r.marketsData)
    .filter(([project]) => !isInvalid(project))
    .map(([project, m]) => ({ cells: { project }, market: number(m.price, 100) }));

export function fileOutcomes(raw: DeepRaw, id: string): FileOutcome[] {
  switch (id) {
    case "round3":
      return raw.round3 ? perRepo(raw.round3) : [];
    case "round2":
      return raw.round2 ? perRepo(raw.round2) : [];
    case "zcash":
      return raw.zcash ? perProposal(raw.zcash) : [];
    case "zcash-q4":
      return raw.zcashQ4 ? perProposal(raw.zcashQ4) : [];
    case "octant":
      return raw.octant ? perProject(raw.octant) : [];
    case "round2-l1":
      return Object.entries(raw.l1?.marketsData ?? {})
        .filter(([name]) => !isInvalid(name) && !isBundle(name))
        .map(([name, m]) => ({
          cells: { repo: name.replace("\\t", "").trim(), parent: "ethereum" },
          market: number(m.price),
        }));
    case "round2-l2": {
      const byId = new Map((raw.l2?.markets ?? []).map((m) => [m.id.toLowerCase(), m]));
      return Object.entries(raw.l2?.marketsData ?? {}).flatMap(([repo, m]) =>
        (byId.get(m.id.toLowerCase())?.outcomes ?? [])
          .map((dependency, i) => ({ cells: { dependency, repo }, market: number(m.prices[i]) }))
          .filter((o) => !isInvalid(o.cells.dependency)),
      );
    }
    case "zcash-nu7":
      // The file numbers the questions as the ballot does, and the answers from 1 without Invalid
      return (raw.nu7?.markets ?? []).flatMap((m, q) =>
        m.outcomes
          .map((answer, i) => ({ answer, market: number(m.prices[i]) }))
          .filter((o) => !isInvalid(o.answer))
          .map((o, i) => ({
            cells: { question: m.shortName.replace(/^q/i, "") || String(q + 1), outcome: String(i + 1) },
            label: `${m.marketName} ${o.answer}`,
            market: o.market,
          })),
      );
    default:
      return [];
  }
}

/** For the contests still open that take a file and whose source loaded */
export function liveFileOutcomes(raw: DeepRaw): Record<string, FileOutcome[]> {
  const out: Record<string, FileOutcome[]> = {};
  for (const { id, finished, incorrect, hidden } of DEEP_CONTESTS as readonly Contest[]) {
    if (finished || incorrect || hidden || !contestCsvFormat(id)) continue;
    const outcomes = fileOutcomes(raw, id);
    if (outcomes.length) out[id] = outcomes;
  }
  return out;
}
