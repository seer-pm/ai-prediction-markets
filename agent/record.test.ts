// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bookPath, isExplained, loadBook, lock, restate, saveBook, usedOf, type Entry } from "./record";

const OWNER = "0x00000000000000000000000000000000000A11cE";
const E = 10n ** 18n;
beforeEach(() => void (process.env.DEEP_STATE_DIR = mkdtempSync(join(tmpdir(), "deep-record-"))));
afterEach(() => {
  rmSync(process.env.DEEP_STATE_DIR!, { recursive: true });
  delete process.env.DEEP_STATE_DIR;
});
const entry = (more: Partial<Entry>) => ({ contest: "c", state: "done", nonce: 0, ...more }) as Entry;

it("counts what is in, and lets no profit raise the limit", () => {
  const book = loadBook(10, OWNER);
  book.entries.push(entry({ cost: String(30n * E) }), entry({ cost: String(-10n * E) }));
  expect(usedOf(book, "c")).toBe(20n * E);
  book.entries.push(entry({ cost: String(99n * E), state: "failed" }), entry({ cost: String(99n * E), contest: "other" }));
  expect(usedOf(book, "c")).toBe(20n * E);
  book.entries.push(entry({ cost: String(-50n * E) }));
  expect(usedOf(book, "c")).toBe(0n);
});

it("comes back as it was saved, and a file that is not whole is an error", () => {
  const book = loadBook(10, OWNER);
  restate(book, "c", 7n * E, { "0xt": 5n * E });
  saveBook(book);
  expect(loadBook(10, OWNER)).toEqual(book);
  expect(usedOf(loadBook(10, OWNER), "c")).toBe(7n * E);
  expect(readdirSync(process.env.DEEP_STATE_DIR!)).toHaveLength(1);
  for (const text of ["", "{", "{}", JSON.stringify({ ...book, owner: "0x1" })]) {
    writeFileSync(bookPath(10, OWNER), text);
    expect(() => loadBook(10, OWNER)).toThrow(/cannot be read/);
  }
});

it("notices tokens it has no record of, and overlooks a speck", () => {
  const book = loadBook(10, OWNER);
  expect(isExplained(book, "c", {})).toBe(true);
  expect(isExplained(book, "c", { "0xt": 10n ** 15n })).toBe(true);
  expect(isExplained(book, "c", { "0xt": E })).toBe(false);
  restate(book, "c", 0n, { "0xt": E });
  expect(isExplained(book, "c", { "0xt": E })).toBe(true);
  expect(isExplained(book, "c", {})).toBe(false);
});

it("lets one run in at a time", () => {
  const first = lock(10, OWNER);
  expect(() => lock(10, OWNER)).toThrow(/Another run/);
  first.release();
  lock(10, OWNER).release();
  expect(readdirSync(process.env.DEEP_STATE_DIR!)).toEqual([]);
});

it("takes over from a run that is gone, also when its process number is in use again", () => {
  const first = lock(10, OWNER); // this very process: alive
  const path = join(process.env.DEEP_STATE_DIR!, readdirSync(process.env.DEEP_STATE_DIR!)[0]);
  const longAgo = new Date(Date.now() - 61_000);
  utimesSync(path, longAgo, longAgo);
  const second = lock(10, OWNER);
  // The first was only asleep: it must not send any more, nor remove the other's lock
  expect(first.check).toThrow(/took over/);
  first.release();
  second.check();
  second.release();
  writeFileSync(path, "999999999 gone");
  lock(10, OWNER).release();
});
