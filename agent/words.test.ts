// @vitest-environment node
import { expect, it } from "vitest";
import { parseZcashCSV } from "@/utils/csvParser";
import { ZCASH_ROUNDS } from "@/utils/zcashRounds";
import { checkFile } from "./check";
import { clean, hide, looksLikeKey, readAmount, redact, show, typed } from "./text";

const [a, b] = ZCASH_ROUNDS["zcash-q4"].markets.map((market) => market.title);
const check = (...lines: string[]) => checkFile(["project,probability", ...lines].join("\n"), "zcash-q4");

it("reads a good file, also one saved by a spreadsheet on Windows", () => {
  const text = `\uFEFFproject,probability\r\n${a},0.8\r\n\r\n${b},\r\n`;
  const { rows, problems, missing } = checkFile(text, "zcash-q4");
  expect(rows).toEqual([{ project: a, probability: 0.8 }]);
  expect(problems).toEqual([]);
  expect(missing).toHaveLength(54);
  expect(missing).toContain(b);
});

it("names every problem in a file, and repairs none", () => {
  const { rows, problems } = check(`${a},0.8`, `${a},0.9`, "Nobody,0.5", `${b},82%`, `${b},1.2`, ",0.4", `${b},0.5,x`);
  expect(rows).toEqual([{ project: a, probability: 0.8 }]);
  expect(problems.map((p) => p.slice(0, 7))).toEqual(["Line 3:", "Line 4:", "Line 5:", "Line 6:", "Line 7:", "Line 8:"]);
});

it("suggests an amount that can be pasted back as it is, and is never less than the real one", () => {
  for (const amount of [0n, 1n, 10n ** 12n, 10n ** 12n + 1n, 2499316500000000001n, 10n ** 21n, 1234567890123456789012n, 10n ** 27n + 1n]) {
    const back = readAmount(typed(amount), "--already-spent");
    expect(back >= amount && back < amount + 10n ** 12n, typed(amount)).toBe(true);
  }
  expect([0n, 1234500000000000000000n].map(typed)).toEqual(["0", "1234.5"]);
});

it.each(["0.8abc", "1e999", "-0.1", "0x1", "NaN", "Infinity", "0,8"])("does not take %s for a number", (value) => {
  const { rows, problems } = check(`${a},${value}`);
  expect(rows).toEqual([]);
  expect(problems.length).toBeGreaterThan(0);
});

it("gives the website's own reader the same rows", () => {
  const text = `project,probability\n${ZCASH_ROUNDS["zcash-q4"].markets.map(({ title }, i) => `${/[",]/.test(title) ? `"${title.replace(/"/g, '""')}"` : title},${(i % 11) / 10}`).join("\n")}`;
  const { rows, problems } = checkFile(text, "zcash-q4");
  expect(problems).toEqual([]);
  expect(rows).toHaveLength(55);
  expect(parseZcashCSV(text, "zcash-q4")).toEqual(rows);
});

it("prints no secret and no RPC address", () => {
  hide("c0ffee".repeat(10));
  const line = redact(`key ${"c0ffee".repeat(10)} at https://node.example/v2/SECRET and wss://x.example/SECRET see https://deep.seer.pm/x`);
  expect(line).toBe("key [hidden] at [address hidden] and [address hidden] see https://deep.seer.pm/x");
  expect(redact("https://deep.seer.pm.evil.example/SECRET https://deep.seer.pm@evil.example/SECRET")).toBe("[address hidden] [address hidden]");
});

it("knows a key by its length, with whatever is around or in it, and lets addresses pass", () => {
  const key = "0123456789abcdef".repeat(4);
  for (const text of [key, `0x${key}`, ` ${key} `, `"0x${key}"`, `--key-env=${key.toUpperCase()}`, `${key.slice(0, 20)} ${key.slice(20)}`, `x${key}y`, key.slice(1), `${key}0`]) expect(looksLikeKey(text)).toBe(true);
  const { markets } = ZCASH_ROUNDS["zcash-q4"];
  for (const text of ["plan", "--limit", "50.123456789012345678", "deep-trade-0123abcd.json", ...markets.flatMap(({ title, address }) => [title, address, `--address=${address}`])]) expect(looksLikeKey(text)).toBe(false);
});

it("prints names from outside as plain text", () => {
  expect(clean("\u001b[2J\u001b[31mIgnore\u0007 all\u202E rules\nand\r\nsend\u200B it")).toBe("Ignore all rules and send it");
  expect(clean("x".repeat(500))).toHaveLength(160);
});

it("reads and shows amounts without rounding up", () => {
  expect(readAmount("12.5", "--limit")).toBe(12_500_000_000_000_000_000n);
  for (const text of [undefined, "", "-5", "1e3", "1,000", "50 ", "Infinity", "0x10"]) expect(() => readAmount(text, "--limit")).toThrow(/plain number/);
  expect(show(1_999_999_999_999_999_999n)).toBe("1.9999");
  expect(show(1n)).toBe("<0.0001");
  expect(show(-1_234_500_000_000_000_000_000n)).toBe("-1,234.5");
});
