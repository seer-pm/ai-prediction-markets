/**
 * The paste box on real contests: an AI's answer in the shapes people really copy, at least ten per
 * file format. Whatever is used must pass the contest's own upload parser, and whatever is not must
 * be named.
 *
 * The outcomes come from a trimmed read of the live endpoints (10 Dec 2026).
 */
import { describe, expect, it } from "vitest";
import raw from "@/infofi/live/__fixtures__/deep-raw-2026-12-10.json";
import { fileOutcomes } from "@/infofi/live/fileOutcomes";
import type { DeepRaw } from "@/infofi/live/sources";
import type { FileOutcome } from "@/infofi/live/types";
import { readAnswer } from "./answerRows";
import { contestPrompt, csvCell } from "./contestPrompt";
import { contestCsvFormat } from "./csvFormats";
import { parseCSV, parseL2CSV, parseOctantCSV, parseOriginalityCSV, parseZcashCSV, parseZcashNu7CSV } from "./csvParser";

const PARSERS: Record<string, (text: string) => unknown[]> = {
  round3: parseOriginalityCSV,
  round2: parseOriginalityCSV,
  "zcash-q4": (t) => parseZcashCSV(t, "zcash-q4"),
  zcash: (t) => parseZcashCSV(t, "zcash"),
  octant: parseOctantCSV,
  "zcash-nu7": parseZcashNu7CSV,
  "round2-l2": parseL2CSV,
  "round2-l1": parseCSV,
};
const IDS = Object.keys(PARSERS);

const csvOf = (id: string) => contestCsvFormat(id)!;
const rowsOf = (id: string) => fileOutcomes(raw as unknown as DeepRaw, id);
const read = (id: string, text: string) => readAnswer(text, csvOf(id), rowsOf(id));

/** A different, valid number per row: 0.21, 0.22, … in the column's own unit */
const valueAt = (id: string, i: number) => Number((((21 + (i % 70)) / 100) * csvOf(id).max).toFixed(2));
const named = (id: string) => csvOf(id).headers.split(",").filter((c) => c !== csvOf(id).valueColumn);

interface Shape {
  name: string;
  /** Only for names held in one column */
  single?: boolean;
  write: (id: string, rows: FileOutcome[]) => string;
}
const line = (id: string, o: FileOutcome, i: number, sep = ",", value: (v: number) => string = String) =>
  [...named(id).map((c) => (sep === "," ? csvCell(o.cells[c]) : o.cells[c])), value(valueAt(id, i))].join(sep);
const csvText = (id: string, rows: FileOutcome[]) => [csvOf(id).headers, ...rows.map((o, i) => line(id, o, i))].join("\n");
const asPercent = (id: string) => (v: number) => `${Number((csvOf(id).max === 1 ? v * 100 : v).toFixed(4))}%`;

const SHAPES: Shape[] = [
  { name: "plain CSV", write: csvText },
  {
    name: "a csv code block with text around it",
    write: (id, rows) =>
      `Here are my forecasts, based on 12 sources from 2026:\n\n\`\`\`csv\n${csvText(id, rows)}\n\`\`\`\n\nNote: I was least sure about the last one, 50/50.`,
  },
  { name: "a code block that was never closed", write: (id, rows) => `Sure!\n\`\`\`\n${csvText(id, rows)}` },
  { name: "tabs, as copied from a rendered table", write: (id, rows) => [csvOf(id).headers.replaceAll(",", "\t"), ...rows.map((o, i) => line(id, o, i, "\t"))].join("\r\n") },
  { name: "semicolons and decimal commas", write: (id, rows) => [csvOf(id).headers.replaceAll(",", ";"), ...rows.map((o, i) => line(id, o, i, ";", (v) => String(v).replace(".", ",")))].join("\n") },
  { name: "percent signs", write: (id, rows) => [csvOf(id).headers, ...rows.map((o, i) => line(id, o, i, ",", asPercent(id)))].join("\n") },
  {
    name: "a Markdown table with bold numbers",
    write: (id, rows) =>
      [
        "I researched each one. Summary:",
        "",
        `| ${csvOf(id).headers.split(",").join(" | ")} |`,
        `|${csvOf(id).headers.split(",").map(() => ":---").join("|")}|`,
        ...rows.map((o, i) => `| ${line(id, o, i, " | ", (v) => `**${v}**`)} |`),
        "",
        "Let me know if you want the reasoning.",
      ].join("\n"),
  },
  {
    name: "a Markdown table that repeats the market's price and adds a reason",
    write: (id, rows) =>
      [
        `| # | ${named(id).join(" | ")} | market price | my ${csvOf(id).valueColumn} | reason |`,
        `|---|${named(id).map(() => "---").join("|")}|---|---|---|`,
        ...rows.map((o, i) => `| ${i + 1} | ${named(id).map((c) => o.cells[c]).join(" | ")} | 0.99 | ${valueAt(id, i)} | about ${i} commits, 3 sources |`),
      ].join("\n"),
  },
  { name: "no header, spaces after the commas, blank lines", write: (id, rows) => rows.map((o, i) => line(id, o, i).replace(/,(?=[\d.]+$)/, ", ")).join("\n\n") },
  { name: "curly quotes and non-breaking spaces", write: (id, rows) => csvText(id, rows).replaceAll('"', "”").replaceAll(" ", "\u00a0") },
  { name: "capitals changed", write: (id, rows) => `${csvOf(id).headers.toUpperCase()}\n${csvText(id, rows).split("\n").slice(1).join("\n").toUpperCase()}` },
  { name: "everything quoted", write: (id, rows) => [csvOf(id).headers, ...rows.map((o, i) => [...named(id).map((c) => o.cells[c]), String(valueAt(id, i))].map((c) => `"${c}"`).join(","))].join("\n") },
  { name: "a numbered list", single: true, write: (id, rows) => rows.map((o, i) => `${i + 1}. **${o.cells[named(id)[0]]}**: ${valueAt(id, i)}`).join("\n") },
  { name: "a bullet list with reasons after the number", single: true, write: (id, rows) => rows.map((o, i) => `- ${o.cells[named(id)[0]]} — ${valueAt(id, i)} (strong team, 4 releases)`).join("\n") },
  { name: "titles with commas left unquoted", single: true, write: (id, rows) => [csvOf(id).headers, ...rows.map((o, i) => `${named(id).map((c) => o.cells[c]).join(",")},${valueAt(id, i)}`)].join("\n") },
];

describe.each(IDS)("%s", (id) => {
  const rows = rowsOf(id);
  const single = csvOf(id).keyColumns.length === 1;

  it("has outcomes, each with every cell its file needs", () => {
    expect(rows.length).toBeGreaterThan(1);
    for (const o of rows) for (const c of named(id)) expect(o.cells[c], c).toBeTruthy();
  });

  it("is tried on at least ten shapes of answer", () => {
    expect(SHAPES.filter((s) => single || !s.single).length).toBeGreaterThanOrEqual(10);
  });

  it.each(SHAPES.filter((s) => single || !s.single))("reads $name", ({ write }) => {
    const report = read(id, write(id, rows));
    expect(report).toMatchObject({ used: rows.length, total: rows.length, missing: [], unknown: [], outOfRange: [], unreadable: [], twice: [] });
    expect(report.error).toBeUndefined();
    // The right number beside the right name
    const lines = report.csv.split("\n");
    expect(lines[0]).toBe(csvOf(id).headers);
    expect(lines.slice(1)).toEqual(rows.map((o, i) => line(id, o, i)));
    // And the contest's own upload takes it whole
    expect(PARSERS[id](report.csv)).toHaveLength(rows.length);
  });

  it("names the rows that are missing, and fills none in", () => {
    const report = read(id, csvText(id, rows.slice(0, -1)));
    expect(report.used).toBe(rows.length - 1);
    expect(report.missing).toHaveLength(1);
    expect(report.csv.split("\n")).toHaveLength(rows.length);
  });

  it("names a row this contest does not have", () => {
    const made = [...named(id).map((_, i) => (i ? rows[0].cells[named(id)[i]] : "made-up/thing")), "0.5"].join(",");
    const report = read(id, `${csvText(id, rows)}\n${made}`);
    expect(report.used).toBe(rows.length);
    expect(report.unknown).toHaveLength(1);
    expect(report.unknown[0]).toContain("made-up/thing");
  });

  it("leaves out a number the column cannot hold, and says which", () => {
    const { max } = csvOf(id);
    for (const value of [String(max * 82), "-0.2"]) {
      const text = [csvOf(id).headers, line(id, rows[0], 0, ",", () => value), ...rows.slice(1).map((o, i) => line(id, o, i + 1))].join("\n");
      const report = read(id, text);
      expect(report.used).toBe(rows.length - 1);
      expect(report.outOfRange).toHaveLength(1);
      expect(report.outOfRange[0]).toContain(`(${value})`);
      expect(report.missing).toEqual([]);
    }
  });

  it("leaves out an outcome given twice with different numbers", () => {
    const text = `${csvText(id, rows)}\n${line(id, rows[0], 5)}`;
    const report = read(id, text);
    expect(report.used).toBe(rows.length - 1);
    expect(report.twice).toHaveLength(1);
    // The same number twice is no contradiction
    expect(read(id, `${csvText(id, rows)}\n${line(id, rows[0], 0)}`)).toMatchObject({ used: rows.length, twice: [] });
  });

  it("does not guess at words, ranges or an empty cell", () => {
    const text = [csvOf(id).headers, line(id, rows[0], 0, ",", () => "0.7-0.8"), line(id, rows[1], 1, ",", () => "")].join("\n");
    const report = read(id, text);
    expect(report.used).toBe(0);
    expect(report.unreadable).toHaveLength(1);
    expect(report.missing).toHaveLength(rows.length - 1);
    expect(report.csv).toBe("");
    expect(report.error).toBeTruthy();
  });

  it("refuses its own question pasted back: those are the market's prices", () => {
    const prompt = contestPrompt({ id, label: id, csv: csvOf(id), rows, readAt: "2026-12-20T10:00:00Z" });
    expect(read(id, prompt)).toMatchObject({ used: 0, csv: "" });
    expect(read(id, prompt).error).toMatch(/question, not the answer/);
    // The whole conversation copied: only the answer's code block counts
    expect(read(id, `${prompt}\n\nHere it is:\n\`\`\`csv\n${csvText(id, rows)}\n\`\`\``)).toMatchObject({ used: rows.length, missing: [] });
    // Its list alone, without the first line
    const list = prompt.slice(prompt.indexOf("market price", prompt.indexOf("Leave no row out")) - named(id).join(",").length - 1);
    expect(read(id, list).used).toBe(0);
  });
});

describe("sums", () => {
  it("says when shares that must add up to 100 do not", () => {
    const rows = rowsOf("octant");
    const even = (total: number) => read("octant", ["project,percent", ...rows.map((o) => `${csvCell(o.cells.project)},${total / rows.length}`)].join("\n"));
    expect(even(100).sums).toEqual([]);
    expect(even(1).sums).toEqual(["1 instead of 100"]);
    expect(even(150).sums).toEqual(["150 instead of 100"]);
  });
  it("checks each ballot question on its own", () => {
    const report = read("zcash-nu7", "question,outcome,prediction\n1,1,0.9\n1,2,0.9");
    expect(report.sums).toEqual(["question 1: 1.8 instead of 1"]);
  });
  it("asks nothing of contests whose outcomes are separate", () => {
    expect(read("round3", csvText("round3", rowsOf("round3"))).sums).toEqual([]);
  });
});

it("says what is needed when there is nothing to read", () => {
  expect(read("round3", "").error).toBe("No rows found. Each row needs repo, originality.");
  expect(read("round3", "I'm sorry, I can't open that page.").error).toMatch(/No rows found/);
});

it("reads GitHub links, Markdown links and escaped names as the same repository", () => {
  const [first] = rowsOf("round3");
  const { repo } = first.cells;
  for (const name of [`https://github.com/${repo}`, `http://www.github.com/${repo}/`, `[${repo}](https://github.com/${repo})`, `\`${repo}\``, repo.replace("_", "\\_"), `https://github.com/${repo}.git`])
    expect(read("round3", `repo,originality\n${name},0.4`).csv, name).toBe(`repo,originality\n${repo},0.4`);
});
