// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { parseOriginalityCSV } from "@/utils/csvParser";
import { ORIGINALITY_R3_MARKETS } from "@/utils/originalityR3Markets";
import { ORIGINALITY_R3_V3_MARKETS } from "@/utils/originalityR3V3Markets";
import { BALLOTS, bundleOf, isSplitter, levelsOf, LISTED_TWICE, moneyOf } from "./ballot";
import { closedReason, type Chain, type Market } from "./chain";
import { CHAINS } from "./chains";
import { checkFile } from "./check";
import { CONTESTS } from "./contests";
import { historyTime } from "./history";
import { joinUp } from "./nested";
import { collateralNeed, DUST, type PlannedMarket, type Situation } from "./plan";
import { legsOf } from "./score";

const contest = CONTESTS.find(({ id }) => id === "round3")!;
const zcash = CONTESTS.find(({ id }) => id === "zcash-q4")!;
const { top, bundles } = levelsOf(contest)!;
const ROUND = contest.round;
const [WEB3J, HYPERLEDGER] = LISTED_TWICE;

describe("the numbers file", () => {
  it("reads as on the website: same repositories, same numbers", () => {
    const file = `repo,originality\n${ORIGINALITY_R3_V3_MARKETS.map(({ repo }, i) => (i % 7 ? `${i % 5 ? "" : "https://github.com/"}${repo},${(i % 11) / 10}` : `${repo},`)).join("\n")}\n`;
    const { rows, problems } = checkFile(file, ROUND);
    expect(problems).toEqual([]);
    const website = parseOriginalityCSV(file).map(({ repo, originality }) => ({ project: repo.replace("https://github.com/", ""), probability: originality }));
    expect(rows).toEqual(website);
    expect(rows).toHaveLength(84);
  });

  it("knows a repository by its exact name only, and says how the list writes it", () => {
    const { rows, problems } = checkFile("repo,originality\nETHEREUM/py_ecc,0.5\nno/such,0.4\nethereum/py_ecc,60\nethereum/py_ecc,60%\n", ROUND);
    expect(rows).toEqual([]);
    expect(problems.join("\n")).toMatch(/Line 2: not a repository in this contest: ETHEREUM\/py_ecc \(the list has ethereum\/py_ecc[^]*Line 3: not a repository in this contest: no\/such\n[^]*Line 4: 60 is outside 0 to 1/);
    expect(checkFile("project,probability\nethereum/py_ecc,0.5\n", ROUND).problems).toEqual(["Line 1 must be exactly: repo,originality"]);
  });

  it("keeps the two names of web3j apart, and says that they are one repository", () => {
    const both = checkFile(`repo,originality\n${WEB3J},0.3\n${HYPERLEDGER},0.7\n`, ROUND);
    expect(both.rows).toEqual([{ project: WEB3J, probability: 0.3 }, { project: HYPERLEDGER, probability: 0.7 }]);
    expect(both.problems).toEqual([]);
    expect(both.notices.join()).toMatch(/one repository on GitHub.*a number for both \(0\.3 and 0\.7\).*up to twice as much/);
    for (const only of LISTED_TWICE) {
      const one = checkFile(`repo,originality\n${only},0.3\n`, ROUND);
      expect(one.rows).toEqual([{ project: only, probability: 0.3 }]);
      expect(one.notices.join()).toMatch(new RegExp(`a number for ${only} only, so the other one is left alone\\. No number is copied`));
    }
    expect(checkFile("repo,originality\nethereum/py_ecc,0.5\n", ROUND).notices).toEqual([]);
    const [a, b] = LISTED_TWICE.map((name) => BALLOTS[ROUND].find(name)!.address);
    expect(a).not.toBe(b);
    expect([bundleOf(a), bundleOf(b)]).toEqual([0, 2]);
  });
});

it("hands the numbers in for the score as the website does: the Up outcome of each repository", () => {
  const legs = legsOf(contest, [{ project: WEB3J, probability: 0.33 }]);
  expect(legs).toEqual([expect.objectContaining({ marketId: BALLOTS[ROUND].find(WEB3J)!.address.toLowerCase(), outcomeIndex: 1, prediction: 0.33 })]);
});

describe("the levels", () => {
  it("every repository is paid in its own token, those in the bundles', and those in sUSDS", () => {
    const own = ORIGINALITY_R3_V3_MARKETS.map(({ address }) => moneyOf(contest, address));
    expect(new Set(own).size).toBe(98);
    expect(new Set([...own, ...bundles.map(({ id }) => moneyOf(contest, id)), moneyOf(contest, top.id)]).size).toBe(102);
    ORIGINALITY_R3_V3_MARKETS.forEach(({ address, bundle, slot, repo }) => {
      expect(moneyOf(contest, address.toUpperCase().replace("0X", "0x"))).toBe(bundles[bundle].tokens[slot]);
      expect(bundles[bundle].names[slot]).toBe(repo);
    });
    expect(bundles.map(({ id }) => moneyOf(contest, id))).toEqual(top.tokens.slice(0, 3));
    expect(moneyOf(contest, top.id)).toBe(contest.collateral.address);
    expect([top, ...bundles].map(({ tokens, names }) => [tokens.length, names.length])).toEqual([[4, 4], [34, 34], [34, 34], [33, 33]]);
  });

  it("a market of another contest is none of them", () => {
    expect(isSplitter(contest, top.id)).toBe(true);
    expect(isSplitter(contest, ORIGINALITY_R3_V3_MARKETS[0].address)).toBe(false);
    expect(isSplitter(zcash, top.id)).toBe(false);
    expect(levelsOf(zcash)).toBeUndefined();
  });

  it("has nothing in common with the earlier set whose questions were wrong", () => {
    const ours = new Set(ORIGINALITY_R3_V3_MARKETS.map(({ address }) => address.toLowerCase()));
    const earlier = ORIGINALITY_R3_MARKETS.map(({ address }) => address.toLowerCase());
    expect(earlier.length).toBeGreaterThan(90);
    expect(earlier.filter((address) => ours.has(address))).toEqual([]);
    expect(CONTESTS.map(({ id }) => id)).not.toContain("round3-incorrect");
  });

  it("only sUSDS turned in at the top counts against the limit", () => {
    const step = (market: string, amount: string): PlannedMarket => ({ market: market as Address, number: 0, project: "", tokens: [], legs: [{ do: "mint", amount }] });
    expect(collateralNeed(contest, [step(top.id, "7"), step(bundles[0].id, "5"), step(ORIGINALITY_R3_V3_MARKETS[0].address, "3")])).toBe(7n);
    expect(collateralNeed(contest, [step(bundles[0].id, "5")])).toBe(0n);
    expect(collateralNeed(zcash, [step(zcash.collateral.address, "5")])).toBe(5n);
  });
});

it("closes at the first answer anywhere, names the question, and has no date", () => {
  const market = (name: string, more: Partial<Market> = {}) => ({ name, answered: false, resolved: false, ...more }) as Market;
  const quiet = [market("A?"), market("B?")];
  expect(contest.closes).toBeUndefined();
  expect(closedReason(contest, quiet, 10n ** 12n)).toBeUndefined();
  expect(closedReason(contest, [market("A?"), market("B?", { answered: true })], 0n)).toMatch(/^its question "B\?" has an answer\. This script stops all new trades.*trading by hand goes on at deep\.seer\.pm$/);
  expect(closedReason(contest, [market("A?", { resolved: true }), market("B?", { answered: true }), market("C?", { answered: true })], 0n)).toMatch(/"A\?" has an answer, and so do 2 others of its markets\./);
  // Once a date is known, it goes in one place
  const dated = { ...contest, closes: "2027-01-10T00:00:00Z" };
  expect(closedReason(dated, quiet, BigInt(Date.parse("2027-01-09T00:00:00Z") / 1000))).toBeUndefined();
  expect(closedReason(dated, quiet, BigInt(Date.parse("2027-01-10T00:00:00Z") / 1000))).toMatch(/closed on 2027-01-10/);
});

describe("joining upwards", () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const amount = () => (random() < 0.1 ? 0n : BigInt(Math.floor(random() * 1e9)) * 10n ** 12n + BigInt(Math.floor(random() * 1e9)));

  it("gives what the smallest holding allows, never more than is held at any level, for 300 random wallets", () => {
    let some = 0;
    for (let i = 0; i < 300; i++) {
      const holdings = Object.fromEntries([top, ...bundles].flatMap(({ tokens }) => tokens.map((token) => [token, i % 3 ? amount() + 10n ** 18n : amount()])));
      const { back, joined } = joinUp({ contest, holdings } as unknown as Situation, (_, held) => ({ least: held, about: held }));
      // The same worked out directly
      const least = (list: bigint[]) => list.reduce((a, b) => (b < a ? b : a));
      const joins = bundles.map(({ tokens }) => least(tokens.map((token) => holdings[token])));
      const counted = joins.map((n) => (n >= DUST ? n : 0n));
      const expected = least(top.tokens.map((token, b) => holdings[token] + (counted[b] ?? 0n)));
      expect(joined.map((j) => j.joins.about)).toEqual(counted);
      expect(back.about).toBe(expected >= DUST ? expected : 0n);
      if (back.about > 0n) some++;
    }
    expect(some).toBeGreaterThan(150);
  });
});

it("says how long reading the chain's history takes", () => {
  const time = (blocks: number) => historyTime({ info: CHAINS[10] } as unknown as Chain, BigInt(blocks));
  expect([time(20_000), time(1_050_000), time(3_500_000)]).toEqual(["about a minute", "about a minute", "about 2 minutes"]);
});
