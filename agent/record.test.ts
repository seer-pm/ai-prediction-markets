// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { usedBy } from "./history";
import { bookPath, isExplained, leftWallet, loadBook, lock, reopen, restate, saveBook, usedOf, type Entry } from "./record";

const OWNER = "0x00000000000000000000000000000000000A11cE";
const E = 10n ** 18n;
beforeEach(() => void (process.env.DEEP_STATE_DIR = mkdtempSync(join(tmpdir(), "deep-record-"))));
afterEach(() => {
  rmSync(process.env.DEEP_STATE_DIR!, { recursive: true });
  delete process.env.DEEP_STATE_DIR;
});
const entry = (more: Partial<Entry>) => ({ contest: "c", kind: "markets", state: "done", nonce: 0, ...more }) as Entry;
const at = (holdings: Record<string, bigint>, sent = 0, money = 0n) => ({ holdings, money, sent, block: { number: 5n } });
const free = () => {};

it("counts what is in, and lets no profit raise the limit", () => {
  const book = loadBook(10, OWNER);
  book.entries.push(entry({ cost: String(30n * E) }), entry({ cost: String(-10n * E) }));
  expect(usedOf(book, "c")).toBe(20n * E);
  book.entries.push(entry({ cost: String(99n * E), state: "failed" }), entry({ cost: String(99n * E), contest: "other" }));
  expect(usedOf(book, "c")).toBe(20n * E);
  book.entries.push(entry({ cost: String(-50n * E) }));
  expect(usedOf(book, "c")).toBe(0n);
});

it("lets no profit raise the limit later either, in the record and in the chain's history", () => {
  const book = loadBook(10, OWNER);
  const costs = [5n, -12n, 8n].map((n) => n * E);
  for (const cost of costs) book.entries.push(entry({ cost: String(cost) }));
  expect(usedOf(book, "c")).toBe(8n * E);
  expect(usedBy({ trades: costs.map((cost) => ({ hash: "0x", cost })), returned: 0n, hashes: new Set() })).toBe(8n * E);
});

it("counts what left the person's own wallet, apart from what the markets took", () => {
  const book = loadBook(10, OWNER);
  const move = (kind: Entry["kind"], amount: bigint, more: Partial<Entry> = {}) => book.entries.push(entry({ kind, amount: String(amount * E), ...more }));
  move("deposit", 20n);
  move("markets", 18n, { cost: String(15n * E) });
  expect([leftWallet(book, "c"), usedOf(book, "c")]).toEqual([20n * E, 15n * E]);
  move("withdraw", 5n);
  move("deposit", 99n, { state: "open" });
  move("deposit", 99n, { state: "failed" });
  move("deposit", 99n, { state: "replaced" });
  expect(leftWallet(book, "c")).toBe(15n * E);
  // More than ever went in is a profit, and makes no room for a second deposit of it
  move("withdraw", 50n);
  move("deposit", 4n);
  expect(leftWallet(book, "c")).toBe(4n * E);
});

it("counts what a node only says was replaced, and no more once something else is seen in its place", () => {
  const book = loadBook(10, OWNER);
  const deposit = entry({ kind: "deposit", amount: String(20n * E), state: "replaced", unproven: true });
  const trade = entry({ amount: String(7n * E), state: "replaced", unproven: true });
  book.entries.push(deposit, trade);
  expect([leftWallet(book, "c"), usedOf(book, "c")]).toEqual([20n * E, 7n * E]);
  delete deposit.unproven;
  delete trade.unproven;
  expect([leftWallet(book, "c"), usedOf(book, "c")]).toEqual([0n, 0n]);
});

it("starts again from the person's figure, but keeps what can still go out", () => {
  const book = loadBook(10, OWNER);
  book.entries.push(entry({ nonce: 1, cost: String(9n * E) }), entry({ nonce: 2, state: "open" }), entry({ nonce: 7, state: "open" }), entry({ nonce: 1, contest: "other" }));
  restate(book, "c", 3n * E, at({}, 5));
  expect(book.entries.map(({ nonce, contest }) => [nonce, contest])).toEqual([[2, "c"], [7, "c"], [1, "other"]]);
  // Number 2 is used by the node's word alone: set aside and not counted, but not forgotten
  expect(book.entries.map(({ state, aside }) => [state, aside])).toEqual([["replaced", true], ["open", undefined], ["done", undefined]]);
  expect([leftWallet(book, "c"), usedOf(book, "c")]).toEqual([3n * E, 3n * E]);
});

it("counts money that is in the trade wallet when the person says what is used", () => {
  const book = loadBook(10, OWNER);
  restate(book, "c", 3n * E, at({}, 5, 8n * E));
  expect([leftWallet(book, "c"), usedOf(book, "c")]).toEqual([11n * E, 3n * E]);
  // Taking some of it back makes room for exactly that
  book.entries.push(entry({ kind: "withdraw", amount: String(6n * E) }));
  expect([leftWallet(book, "c"), usedOf(book, "c")]).toEqual([5n * E, 3n * E]);
});

it("opens one again that was only taken for replaced, once its number turns out not to be used", () => {
  const book = loadBook(10, OWNER);
  const gone = { kind: "deposit", amount: String(20n * E), state: "replaced", unproven: true } as const;
  book.entries.push(entry({ ...gone, nonce: 4 }), entry({ ...gone, nonce: 5 }), entry({ ...gone, nonce: 5, contest: "other" }), entry({ ...gone, nonce: 5, unproven: undefined }));
  reopen(book, "c", 5);
  expect(book.entries.map(({ state, unproven }) => [state, unproven])).toEqual([["replaced", true], ["open", undefined], ["replaced", true], ["replaced", undefined]]);
  // Also when the person has just said what is used: it can still go out on top of that
  book.entries[1].state = "replaced";
  book.entries[1].unproven = true;
  restate(book, "c", 0n, at({}, 5));
  expect(book.entries.filter(({ contest }) => contest === "c").map(({ nonce, state }) => [nonce, state])).toEqual([[4, "replaced"], [5, "open"]]);
});

it("keeps one that was set aside through a second answer, and opens it once its number turns out not to be used", () => {
  const book = loadBook(10, OWNER);
  book.entries.push(entry({ kind: "deposit", amount: String(20n * E), nonce: 4, state: "open" }));
  restate(book, "c", 0n, at({}, 9));
  restate(book, "c", 0n, at({}, 9));
  expect(leftWallet(book, "c")).toBe(0n);
  saveBook(book, free);
  const later = loadBook(10, OWNER);
  reopen(later, "c", 5);
  expect(later.entries.map(({ state, aside }) => [state, aside])).toEqual([["replaced", true]]);
  reopen(later, "c", 4);
  expect(later.entries.map(({ state, aside }) => [state, aside])).toEqual([["open", undefined]]);
});

it("comes back as it was saved, and a file that is not whole is an error", () => {
  const book = loadBook(10, OWNER);
  restate(book, "c", 7n * E, at({ "0xt": 5n * E }));
  saveBook(book, free);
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
  restate(book, "c", 0n, at({ "0xt": E }));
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
  const loadBookAsBefore = loadBook(10, OWNER);
  const longAgo = new Date(Date.now() - 61_000);
  utimesSync(path, longAgo, longAgo);
  const second = lock(10, OWNER);
  const newer = loadBook(10, OWNER);
  newer.entries.push(entry({ cost: String(30n * E) }));
  saveBook(newer, second.check);
  // The first was only asleep: it must not send any more, overwrite the record, nor remove the other's lock
  expect(() => saveBook(loadBookAsBefore, first.check)).toThrow(/took over/);
  expect(usedOf(loadBook(10, OWNER), "c")).toBe(30n * E);
  expect(first.check).toThrow(/took over/);
  first.release();
  second.check();
  second.release();
  writeFileSync(path, "999999999 gone");
  lock(10, OWNER).release();
});
