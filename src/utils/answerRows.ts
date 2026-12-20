/**
 * Reads an AI's whole answer (or rows copied from anywhere) into the file a contest takes.
 *
 * It forgives how an answer is written: code fences, text around the table, Markdown tables and
 * lists, tabs or semicolons, percent signs, GitHub links, quotes. It never forgives what it says:
 * a row is used only if it names an outcome of this contest and holds one number in range.
 * Everything else comes back by name, and nothing is filled in.
 */
import type { FileOutcome } from "@/infofi/live/types";
import { csvCell, PROMPT_START } from "./contestPrompt";
import type { ContestCsvFormat } from "./csvFormats";

export interface AnswerReport {
  /** The rows that can be used, as a file for this contest; "" when there are none */
  csv: string;
  used: number;
  total: number;
  /** Outcomes the text does not give a number for */
  missing: string[];
  /** Rows that name nothing in this contest */
  unknown: string[];
  /** Known outcomes whose number the column cannot hold */
  outOfRange: string[];
  /** Known outcomes with no single readable number beside them */
  unreadable: string[];
  /** Known outcomes given more than once with different numbers */
  twice: string[];
  /** What the numbers add up to, where the contest wants a total and they miss it */
  sums: string[];
  /** Nothing could be used, and why */
  error?: string;
}

const NUMBER = String.raw`[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[-+]?\d+)?`;
const WHOLE_NUMBER = new RegExp(`^[~≈]?\\s*(${NUMBER})\\s*(%|percent)?$`, "i");

const tidy = (text: string) =>
  text
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/\r\n?/g, "\n");

/** Markdown and quoting off a cell: `**[a/b](https://…)**`, "`a\_b`", `"a"` */
const bare = (cell: string) =>
  cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:[^>]*)>/g, "$1")
    .replace(/\\([_*`~\-#|[\]().])/g, "$1")
    .replace(/[*`]/g, "")
    .trim()
    .replace(/^"(.*)"$/s, "$1")
    .replace(/""/g, '"')
    .trim();

/** One spelling per outcome, whatever the case, link prefix or spacing */
const keyOf = (cell: string) =>
  tidy(bare(cell))
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
    .replace(/(?:\.git)?\/*$/i, "")
    .replace(/^(?:question|outcome|q)\s*#?(\d+)$/i, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

interface Read {
  value: number;
  percent: boolean;
}
function readNumber(cell: string): Read | null {
  const m = WHOLE_NUMBER.exec(bare(cell));
  return m && { value: Number(m[1].replace(",", ".")), percent: !!m[2] };
}

/** Splits on one separator, leaving quoted parts whole and the cells untrimmed */
function split(line: string, separator: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    if (char === separator && !quoted) {
      cells.push(cell);
      cell = "";
    } else cell += char;
  }
  cells.push(cell);
  return cells;
}

interface Header {
  width: number;
  /** Position of each of the file's columns, -1 where the table has none */
  at: Record<string, number>;
  /** Its value column says "%" */
  percent: boolean;
  /** Columns that hold the market's number, not the answer's */
  market: Set<number>;
}

type Row =
  | { kind: "value"; key: string; read: Read }
  | { kind: "blank" | "unreadable"; key: string }
  | { kind: "unknown"; name: string };

export function readAnswer(text: string, csv: ContestCsvFormat, outcomes: FileOutcome[]): AnswerReport {
  const columns = csv.headers.split(",").map((c) => c.trim());
  const { keyColumns, valueColumn, max, addsUpTo } = csv;
  const idOf = (cells: string[]) => cells.map(keyOf).join("\u0001");
  const known = new Map(outcomes.map((o) => [idOf(keyColumns.map((c) => o.cells[c])), o]));
  const single = keyColumns.length === 1;
  const byLength = single ? [...known.keys()].sort((a, b) => b.length - a.length) : [];
  const nameOf = (o: FileOutcome) =>
    o.label ? `${keyColumns.map((c) => `${c} ${o.cells[c]}`).join(", ")}` : keyColumns.map((c) => o.cells[c]).join(" in ");

  function headerOf(cells: string[]): Header | null {
    const names = cells.map((c) => keyOf(c));
    if (names.some((n) => n.length > 48 || readNumber(n))) return null;
    const isMarket = (n: string) => /\b(market|price|current)\b/.test(n);
    const column = (name: string) => {
      const exact = names.indexOf(name);
      return exact >= 0 ? exact : names.findIndex((n) => !isMarket(n) && new RegExp(`\\b${name}\\b`).test(n));
    };
    const at = Object.fromEntries(columns.map((c) => [c, column(c)]));
    if (at[valueColumn] < 0 && !keyColumns.some((c) => names.includes(c))) return null;
    return {
      width: cells.length,
      at,
      percent: at[valueColumn] >= 0 && names[at[valueColumn]].includes("%"),
      market: new Set(names.flatMap((n, i) => (isMarket(n) ? [i] : []))),
    };
  }
  const plain: Header = {
    width: columns.length,
    at: Object.fromEntries(columns.map((c, i) => [c, i])),
    percent: false,
    market: new Set(),
  };

  function rowOf(cells: string[], header: Header | null, separator: string): Row | null {
    const numbers = (skip: (i: number) => boolean, shift = (i: number) => i) =>
      cells.flatMap((c, i) => {
        const read = skip(i) || header?.market.has(shift(i)) ? null : readNumber(c);
        return read ? [read] : [];
      });
    const settle = (key: string, cell: string | undefined, percent: boolean): Row => {
      if (cell === undefined || !bare(cell)) return { kind: "blank", key };
      const read = readNumber(cell);
      return read ? { kind: "value", key, read: { ...read, percent: read.percent || percent } } : { kind: "unreadable", key };
    };

    if (!single) {
      // Names made of several columns (a question and its answer number): only by position
      const table = header ?? plain;
      if (cells.length !== table.width || table.at[valueColumn] < 0 || keyColumns.some((c) => table.at[c] < 0)) return null;
      const parts = keyColumns.map((c) => cells[table.at[c]]);
      if (parts.some((p) => !bare(p))) return null;
      const key = idOf(parts);
      if (known.has(key)) return settle(key, cells[table.at[valueColumn]], table.percent);
      return readNumber(cells[table.at[valueColumn]]) ? { kind: "unknown", name: parts.map(bare).join(", ") } : null;
    }

    // A title with commas may come unquoted, so it can span several cells: the longest match wins
    let found: { key: string; from: number; to: number } | null = null;
    for (let from = 0; from < cells.length; from++)
      for (let to = cells.length; to > from; to--) {
        const key = keyOf(cells.slice(from, to).join(separator));
        if (known.has(key) && (!found || to - from > found.to - found.from)) found = { key, from, to };
      }
    if (found) {
      const { key, from, to } = found;
      const extra = to - from - 1;
      const column = (i: number) => (i >= to ? i - extra : i);
      const table = header ?? plain;
      const keyAt = table.at[keyColumns[0]];
      const valueAt = table.at[valueColumn];
      if (cells.length - extra === table.width && valueAt >= 0 && (keyAt < 0 || keyAt === from)) {
        return settle(key, cells[valueAt > from ? valueAt + extra : valueAt], table.percent);
      }
      const read = numbers((i) => i >= from && i < to, column);
      if (read.length === 1) return { kind: "value", key, read: read[0] };
      const rest = cells.filter((c, i) => (i < from || i >= to) && bare(c));
      return { kind: rest.length ? "unreadable" : "blank", key };
    }
    // Shaped like a row of this table, but naming nothing in it
    const table = header ?? plain;
    const keyAt = Math.max(0, table.at[keyColumns[0]]);
    const name = bare(cells[keyAt] ?? "");
    if (cells.length >= 2 && name && !readNumber(name) && numbers((i) => i === keyAt).length) return { kind: "unknown", name };
    return null;
  }

  /** "ethereum/go-ethereum: 0.15 because …" */
  function listed(line: string): Row | null {
    const n = keyOf(line);
    const key = byLength.find((k) => n.startsWith(k));
    if (!key) return null;
    const after = new RegExp(`^["')\\]]*[\\s:=>(,-]+[~≈]?(${NUMBER})\\s*(%|percent)?(.*)$`, "i").exec(n.slice(key.length));
    if (!after) return null;
    // "0.7-0.8", "0.7 to 0.8", "3/10": not one number
    if (/^\s*(?:-|to|\/|or)\s*[\d.,]/.test(after[3]) || /^[\w.]/.test(after[3])) return { kind: "unreadable", key };
    return { kind: "value", key, read: { value: Number(after[1].replace(",", ".")), percent: !!after[2] } };
  }

  function rowsOf(lines: string[]): Row[] {
    const rows: Row[] = [];
    let header: Header | null = null;
    for (const raw of lines) {
      const line = raw.trim().replace(/^(?:[-*+•]|\d+[.)])\s+/, "");
      if (!line || /^[\s|:+-]+$/.test(line)) continue;
      let row: Row | null = null;
      for (const s of ["|", "\t", ";", ","]) {
        if (!line.includes(s)) continue;
        const cells = split(s === "|" ? line.replace(/^\||\|$/g, "") : s === "\t" ? raw : line, s);
        const named = headerOf(cells);
        if (named) {
          header = named;
          row = null;
          break;
        }
        const read = rowOf(cells, header, s);
        // A match beats "names nothing here": another separator may still read the line
        if (read && (!row || row.kind === "unknown")) row = read;
        if (row && row.kind !== "unknown") break;
      }
      // Under a header, a row whose only number is the market's stays unread: never as the answer's
      if (!row || row.kind === "unknown" || (row.kind === "unreadable" && !header)) row = listed(line) ?? row;
      if (row) rows.push(row);
    }
    return rows;
  }

  // The answer is what stands in a code block, if any block holds rows; else the whole text
  const lines = tidy(text).split("\n");
  const fenced: string[] = [];
  let open = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) open = !open;
    else if (open) fenced.push(line);
  }
  const usable = (rows: Row[]) => rows.some((r) => r.kind === "value");
  let rows = rowsOf(fenced);
  const isQuestion = !usable(rows) && text.includes(PROMPT_START);
  if (!usable(rows)) rows = isQuestion ? [] : rowsOf(lines);

  const values = new Map<string, number>();
  const bad = { outOfRange: new Map<string, string>(), unreadable: new Set<string>(), twice: new Map<string, string>() };
  const unknown = new Set<string>();
  for (const row of rows) {
    if (row.kind === "unknown") unknown.add(row.name);
    else if (row.kind === "unreadable") bad.unreadable.add(row.key);
    else if (row.kind === "value") {
      const { value: given, percent } = row.read;
      const value = percent && max === 1 ? Number((given / 100).toFixed(8)) : given;
      if (!Number.isFinite(value) || value < 0 || value > max) {
        bad.outOfRange.set(row.key, `${given}${percent ? "%" : ""}`);
        continue;
      }
      const before = values.get(row.key);
      if (before !== undefined && before !== value) bad.twice.set(row.key, `${bad.twice.get(row.key) ?? before}, ${value}`);
      else values.set(row.key, value);
    }
  }
  // A number out of range, or a second and different one, puts the outcome's other number in doubt too
  for (const key of [...bad.outOfRange.keys(), ...bad.twice.keys()]) values.delete(key);
  for (const key of values.keys()) bad.unreadable.delete(key);

  const entries = [...known];
  const list = (pick: (key: string) => string | false | undefined) =>
    entries.flatMap(([key, o]) => {
      const detail = pick(key);
      return detail === false || detail === undefined ? [] : [detail ? `${nameOf(o)} (${detail})` : nameOf(o)];
    });
  const seen = (key: string) => values.has(key) || bad.outOfRange.has(key) || bad.unreadable.has(key) || bad.twice.has(key);
  const used = entries.filter(([key]) => values.has(key));

  const sums: string[] = [];
  if (addsUpTo && used.length) {
    const groups = new Map<string, { sum: number; used: number; all: number }>();
    for (const [key, o] of entries) {
      const name = addsUpTo.within ? o.cells[addsUpTo.within] : "";
      const g = groups.get(name) ?? { sum: 0, used: 0, all: 0 };
      g.all++;
      const v = values.get(key);
      if (v !== undefined) {
        g.sum += v;
        g.used++;
      }
      groups.set(name, g);
    }
    for (const [name, g] of groups) {
      const off = g.sum - addsUpTo.total;
      const slack = addsUpTo.total * 0.02;
      if (g.used && (off > slack || (g.used === g.all && off < -slack)))
        sums.push(`${name ? `${addsUpTo.within} ${name}: ` : ""}${Number(g.sum.toPrecision(3))} instead of ${addsUpTo.total}`);
    }
  }

  return {
    csv: used.length
      ? [csv.headers, ...used.map(([key, o]) => columns.map((c) => (c === valueColumn ? String(values.get(key)) : csvCell(o.cells[c] ?? ""))).join(","))].join("\n")
      : "",
    used: used.length,
    total: entries.length,
    missing: list((key) => !seen(key) && ""),
    unknown: [...unknown],
    outOfRange: list((key) => bad.outOfRange.get(key)),
    unreadable: list((key) => bad.unreadable.has(key) && ""),
    twice: list((key) => bad.twice.get(key)),
    sums,
    error: isQuestion
      ? "That is the question, not the answer. Paste what the AI wrote back."
      : used.length
        ? undefined
        : rows.length
          ? "None of these rows can be used."
          : `No rows found. Each row needs ${columns.join(", ")}.`,
  };
}
