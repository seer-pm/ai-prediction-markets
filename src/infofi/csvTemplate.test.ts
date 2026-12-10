/**
 * The contest page's "Download CSV template" (deep.js exampleText) must be a file the contest's own
 * upload accepts: Round 2 · L2's once left `dependency` empty and failed its own parser (audit D5).
 *
 * The fixture is a trimmed read of the live endpoints (10 Dec 2026): pools, questions and most rows
 * cut, the shapes untouched.
 */
import { describe, expect, it, vi } from "vitest";

// jsdom has no matchMedia, and the winner's ui.js reads it as it loads
vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});
import {
  parseCSV,
  parseL2CSV,
  parseOctantCSV,
  parseOriginalityCSV,
  parseZcashCSV,
  parseZcashNu7CSV,
} from "@/utils/csvParser";
import raw from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepRaw } from "./live/sources";
import { listeners, makeDeep } from "./deepRuntime";

const PARSERS: Record<string, (text: string) => unknown[]> = {
  round3: parseOriginalityCSV,
  round2: parseOriginalityCSV,
  "round2-l2": parseL2CSV,
  "round2-l1": parseCSV,
  octant: parseOctantCSV,
  "zcash-nu7": parseZcashNu7CSV,
  zcash: (t) => parseZcashCSV(t, "zcash"),
  "zcash-q4": (t) => parseZcashCSV(t, "zcash-q4"),
};

function deep() {
  const live = buildDeepLive(raw as unknown as DeepRaw);
  const root = document.createElement("div");
  return makeDeep(root, "contest", live, undefined, { navigate: () => {}, listen: listeners().listen });
}

describe("CSV template", () => {
  const D = deep();
  const withCsv = (D.contests as { id: string; csv: { headers: string } | null }[]).filter((c) => c.csv);

  it("covers every contest that takes a file", () => {
    expect(withCsv.map((c) => c.id).sort()).toEqual(Object.keys(PARSERS).sort());
  });

  it.each(Object.keys(PARSERS))("%s: its template passes its own upload parser", (id) => {
    const c = D.contest(id);
    const text: string = D.exampleText(c);
    expect(text.split("\n")[0]).toBe(c.csv.headers);
    const rows = PARSERS[id](text);
    expect(rows.length).toBeGreaterThan(0);
    // No cell left empty: an empty value is how a file skips a row, so it would trade nothing
    for (const line of text.split("\n").slice(1)) expect(line.split(",")).not.toContain("");
  });

  it("round2-l2: a row per repository's largest dependency, named as the market names it", () => {
    const c = D.contest("round2-l2");
    const rows = parseL2CSV(D.exampleText(c));
    const live = D.data(c).rows as { key: string; deps: [string, number][] }[];
    expect(rows.length).toBe(Math.min(10, live.length));
    rows.forEach((r, i) => {
      expect(r.repo).toBe(`https://github.com/${live[i].key}`);
      expect(r.dependency.replace("https://github.com/", "").toLowerCase()).toBe(live[i].deps[0][0].toLowerCase());
    });
  });
});
