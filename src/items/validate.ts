import { itemKind, type ItemContest } from "./contests";
import { itemSlug } from "./slug";
import type { Claim, ItemContent } from "./types";

/** The longest a text may be, in characters. Short is the point: what does not fit is not said. */
export const LIMITS = {
  summary: 90,
  point: 125,
  swing: 150,
  decision: 110,
  fact: 28,
  label: 44,
  note: 80,
  partsNote: 160,
  sourceTitle: 48,
} as const;

/** Points on each side. Two only where a side honestly has no third: a weak point to fill up is worse. */
const POINTS = { min: 2, max: 3 } as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Words that judge or sell instead of saying what is there. The two sides are facts, the reader judges. */
const LOADED =
  /\b(obviously|clearly|undoubtedly|best|worst|amazing|impressive|excellent|powerful|seamless|robust|innovative|cutting-edge|world-class|game-chang\w+|probably|presumably|arguably|seems? to|appears? to|likely)\b/i;

/**
 * Every rule a content file breaks, in words its writer can act on. Empty when it is right.
 * Whether its links answer is checked by `npm run check:items`; whether its claims are true, by a reader.
 */
export function checkItem(file: { contestId: string; slug: string }, data: unknown, contest: ItemContest | undefined, today: string): string[] {
  const out: string[] = [];
  if (!contest) return [`"${file.contestId}" has no entry in src/items/contests.ts`];
  if (typeof data !== "object" || !data) return ["is not an object"];
  const item = data as ItemContent;
  const kind = itemKind(contest);
  const used = new Set<string>();

  const text = (where: string, value: unknown, max: number) => {
    if (typeof value !== "string" || !value.trim()) return void out.push(`${where}: has no text`);
    if (value.length > max) out.push(`${where}: ${value.length} characters, at most ${max}`);
    if (value !== value.trim()) out.push(`${where}: starts or ends with a space`);
    if (/[—–]/.test(value)) out.push(`${where}: has a dash between words; use a full stop or a comma`);
    if (/!/.test(value)) out.push(`${where}: has an exclamation mark`);
    const loaded = LOADED.exec(value);
    if (loaded) out.push(`${where}: "${loaded[0]}" is an opinion or a guess, not a fact`);
  };
  const sourced = (where: string, sources: unknown) => {
    if (!Array.isArray(sources) || !sources.length) return void out.push(`${where}: has no source`);
    for (const id of sources) {
      used.add(id);
      if (!item.sources?.[id]) out.push(`${where}: names the source "${id}", which is not in "sources"`);
    }
  };
  const claim = (where: string, value: Claim | undefined, max: number, isSentence = true) => {
    text(where, value?.text, max);
    sourced(where, value?.sources);
    if (isSentence && typeof value?.text === "string" && !/[.?]$/.test(value.text)) out.push(`${where}: does not end with a full stop`);
  };

  if (!contest.items.includes(item.item)) out.push(`item: "${item.item}" is not an item of ${file.contestId}; copy the name as the contest lists it`);
  else if (itemSlug(item.item) !== file.slug) out.push(`item: the file for "${item.item}" must be called ${itemSlug(item.item)}.json`);

  claim("summary", item.summary, LIMITS.summary);

  for (const [id, source] of Object.entries(item.sources ?? {})) {
    text(`sources.${id}.title`, source.title, LIMITS.sourceTitle);
    if (!/^https:\/\/[^\s]+$/.test(source.url ?? "")) out.push(`sources.${id}: needs an https address`);
    if (!DAY.test(source.read ?? "") || Number.isNaN(Date.parse(source.read))) out.push(`sources.${id}: "read" must be the day it was read, like 2027-01-02`);
    else if (source.read > today) out.push(`sources.${id}: was read on ${source.read}, which has not come yet`);
    // A file on a branch changes under the claim; the same file at a commit stays what was read
    if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/(blob|tree)\/(?![0-9a-f]{40}(\/|$))/.test(source.url ?? "")) out.push(`sources.${id}: link the file at a full commit id, not at a branch`);
  }

  const keys = kind.facts.map((fact) => fact.key);
  for (const key of keys) {
    const fact = item.facts?.[key];
    text(`facts.${key}`, fact?.value, LIMITS.fact);
    sourced(`facts.${key}`, fact?.sources);
    const form = kind.facts.find((f) => f.key === key)?.form;
    if (form && typeof fact?.value === "string" && !form.is.test(fact.value)) out.push(`facts.${key}: "${fact.value}" must be written like ${form.like}`);
  }
  for (const key of Object.keys(item.facts ?? {})) if (!keys.includes(key)) out.push(`facts.${key}: this kind of page has no such fact (it has ${keys.join(", ")})`);

  for (const side of ["for", "against"] as const) {
    const points = item[side] ?? [];
    if (points.length < POINTS.min || points.length > POINTS.max) out.push(`${side}: has ${points.length} points, each side needs ${POINTS.max} (${POINTS.min} where it honestly has no more)`);
    points.forEach((point, i) => claim(`${side}[${i}]`, point, LIMITS.point));
  }
  // One side with much longer texts reads as the stronger one
  const length = (side: "for" | "against") => (item[side] ?? []).reduce((sum, point) => sum + (point.text?.length ?? 0), 0);
  const [a, b] = [length("for"), length("against")];
  if (Math.max(a, b) > 1.5 * Math.min(a, b)) out.push(`for/against: one side is much longer than the other (${a} and ${b} characters)`);

  if (item.swing) claim("swing", item.swing, LIMITS.swing);
  if (item.decision) {
    text("decision.title", item.decision.title, LIMITS.label);
    if (typeof item.decision.approved !== "boolean") out.push("decision.approved: must be true or false");
    claim("decision", item.decision, LIMITS.decision);
  }

  const parts = item.parts ?? [];
  parts.forEach((part, i) => {
    text(`parts[${i}]`, part.label, LIMITS.label);
    sourced(`parts[${i}]`, part.sources);
    if (kind.partsAreAmounts) {
      if (!(typeof part.usd === "number" && part.usd > 0)) out.push(`parts[${i}]: needs an amount in "usd"`);
    } else {
      text(`parts[${i}].note`, part.note, LIMITS.note);
    }
  });
  if (kind.partsAreAmounts) {
    const asked = contest.askedUsd?.[item.item];
    const sum = parts.reduce((total, part) => total + (part.usd ?? 0), 0);
    if (asked === undefined) out.push("parts: the contest does not say how much this item asked for (askedUsd)");
    else if (!item.partsNote && Math.abs(sum - asked) > 0.005) out.push(`parts: add up to $${sum}, but $${asked} was asked for; say why in "partsNote" if the application has it so`);
    if (parts.length === 1) out.push("parts: one line is no split; leave it out and say what the amount is for in \"partsNote\"");
    if (item.partsNote) claim("partsNote", item.partsNote, LIMITS.partsNote);
  } else {
    if (!parts.length) out.push("parts: is empty");
    if (item.partsNote) out.push("partsNote: only for amounts of money");
  }

  for (const id of Object.keys(item.sources ?? {})) if (!used.has(id)) out.push(`sources.${id}: no claim uses it`);
  return out;
}

/** The words of a sentence, without what differs between two copies of it: figures and punctuation */
const words = (text: string) => new Set(text.toLowerCase().match(/[a-z]{3,}/g) ?? []);

/** Sentences that two pages share, or nearly: each page says what is particular to its own item */
export function sameTexts(files: readonly { name: string; item: ItemContent }[]): string[] {
  const all = files.flatMap(({ name, item }) =>
    [item.summary, ...(item.for ?? []), ...(item.against ?? []), ...(item.swing ? [item.swing] : [])].map((claim) => ({ name, text: claim?.text ?? "", words: words(claim?.text ?? "") })),
  );
  const out: string[] = [];
  for (const [i, a] of all.entries())
    for (const b of all.slice(i + 1)) {
      if (a.name === b.name || Math.min(a.words.size, b.words.size) < 5) continue;
      const shared = [...a.words].filter((word) => b.words.has(word)).length;
      if (shared / (a.words.size + b.words.size - shared) >= 0.75) out.push(`${a.name} and ${b.name} say nearly the same: "${a.text}" / "${b.text}"`);
    }
  return out;
}

/** Two items of one contest that would share an address */
export function sameSlugs(contest: ItemContest): string[] {
  const seen = new Map<string, string>();
  const out: string[] = [];
  for (const name of contest.items) {
    const slug = itemSlug(name);
    const other = seen.get(slug);
    if (other !== undefined) out.push(`"${other}" and "${name}" would both be ${slug}`);
    seen.set(slug, name);
  }
  return out;
}
