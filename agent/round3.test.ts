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
import { atStake, collateralNeed, DUST, type PlannedMarket, type Situation } from "./plan";
import { legsOf } from "./score";
import { leftIn } from "./sendBack";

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

it("says what the trades win and lose against holding each repository's own token", () => {
  const e18 = (n: number) => String(BigInt(Math.round(n * 1e6)) * 10n ** 12n);
  const swap = (action: "buy" | "sell", side: "UP" | "DOWN", amountIn: number, out: number) => ({ do: "swap" as const, action, side, amountIn: e18(amountIn), out: e18(out), minOut: "0", fee: 0, priceBefore: 0, priceAfter: 0 });
  const market = (probability: number, legs: PlannedMarket["legs"]): PlannedMarket => ({ market: top.id, number: 1, project: "", probability, tokens: [], legs });
  // 10 sets, the 10 Down sold for 2, 2.5 Up bought with that: 12.5 Up for 10. At 0.9 they are worth 11.25; at 0 nothing
  const up = market(0.9, [{ do: "mint", amount: e18(10) }, swap("sell", "DOWN", 10, 2), swap("buy", "UP", 2, 2.5)]);
  // 8 Down bought for 4: at a score of 0.25 they are worth 6; at 1 nothing
  const down = market(0.25, [swap("buy", "DOWN", 4, 8)]);
  const both = atStake([up, down]);
  expect(both.right).toBeCloseTo(1.25 + 2, 9);
  expect(both.best).toBeCloseTo(2.5 + 4, 9);
  expect(both.worst).toBeCloseTo(-10 - 4, 9);
  expect(atStake([market(0.5, [])])).toEqual({ right: 0, best: 0, worst: 0 });
});

describe("what is still in the contest, for sending the ETH back", () => {
  const repo = ORIGINALITY_R3_V3_MARKETS[0].address.toLowerCase();
  const TOKENS = ["0xd0", "0xd1", "0xd2"];
  const ONE = 10n ** 18n;
  const left = (held: number, { invalidOf, more, ...changes }: { invalidOf?: number; more?: Record<string, bigint>; own?: bigint[]; bundle?: bigint[]; top?: bigint[] } = {}) => {
    const market = (id: string, tokens: string[], payouts?: bigint[]) => ({ id, tokens, payouts: payouts ?? tokens.map(() => 0n), resolved: !!payouts }) as unknown as Market;
    const markets = [market(repo, TOKENS, changes.own), ...bundles.map((b, i) => market(b.id, b.tokens, i === 0 ? changes.bundle : undefined)), market(top.id, top.tokens, changes.top)];
    return leftIn({ contest, markets, holdings: { [TOKENS[held]]: 2n * ONE, ...(invalidOf ? { [bundles[0].tokens.at(-1)!]: ONE } : {}), ...more } } as unknown as Situation);
  };
  const paysOnly = (n: number, slot: number) => Array.from({ length: n }, (_, i) => (i === slot ? 1n : 0n));
  const { slot } = ORIGINALITY_R3_V3_MARKETS[0];

  it("Up or Down can still be sold or pay; Invalid alone can't be sold", () => {
    expect([left(0), left(1)]).toEqual([{ open: 1, invalid: false, crumbs: 0n }, { open: 1, invalid: false, crumbs: 0n }]);
    expect([left(2), left(2, { invalidOf: 1 })]).toEqual([{ open: 0, invalid: true, crumbs: 0n }, { open: 0, invalid: true, crumbs: 0n }]);
  });
  it("with a result, only what is paid counts", () => {
    expect(left(1, { own: paysOnly(3, 1) })).toEqual({ open: 1, invalid: false, crumbs: 0n });
    expect(left(0, { own: paysOnly(3, 1) })).toEqual({ open: 0, invalid: false, crumbs: 0n });
    expect(left(2, { own: paysOnly(3, 2) })).toEqual({ open: 1, invalid: false, crumbs: 0n });
  });
  it("a repository that is certain to be paid nothing is not waited for, on either level", () => {
    const n = bundles[0].tokens.length;
    expect(left(1, { bundle: paysOnly(n, slot) }).open).toBe(1);
    expect(left(1, { bundle: paysOnly(n, slot ? 0 : 1) })).toEqual({ open: 0, invalid: false, crumbs: 0n });
    expect(left(1, { top: paysOnly(4, 0) }).open).toBe(1);
    expect(left(1, { top: paysOnly(4, 1) })).toEqual({ open: 0, invalid: false, crumbs: 0n });
  });
  it("counts what it can pay at the very most, level by level; under one sUSDS it is crumbs", () => {
    const [a, b] = bundles;
    // 2 of Up; as much again in the repository's own token and in its bundle's: at most 2 + 2 + 2
    const held = (up: bigint, own: bigint, bundle: bigint, other: bigint) => ({ [TOKENS[0]]: 0n, [TOKENS[1]]: up, [a.tokens[slot]]: own, [top.tokens[0]]: bundle, [b.tokens[3]]: other });
    expect(left(0, { more: held(ONE / 4n, ONE / 4n, ONE / 4n, 0n) })).toEqual({ open: 0, invalid: false, crumbs: (ONE * 3n) / 4n });
    // Another bundle's tokens do not come on top: the bundles share what is paid
    expect(left(0, { more: held(ONE / 4n, ONE / 4n, ONE / 4n, ONE / 2n) }).crumbs).toBe((ONE * 3n) / 4n);
    expect(left(0, { more: held(ONE / 2n, ONE / 4n, ONE / 4n, 0n) })).toMatchObject({ crumbs: 0n, open: 3 });
    // With a result it is worth what was paid: a third of its bundle's token
    const third = a.tokens.map((_, i) => (i === slot ? 1n : i === 5 ? 2n : 0n));
    expect(left(0, { more: held(ONE, 0n, 0n, 0n), bundle: third }).crumbs).toBe(ONE / 3n);
  });
});
