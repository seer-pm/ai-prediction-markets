// @vitest-environment node
import { expect, it } from "vitest";
import { ZCASH_Q4_MARKETS } from "@/utils/zcashQ4Markets";
import { closedReason, readMarkets, readPools, type Chain, type Market } from "./chain";
import { CHAINS } from "./chains";
import { CONTESTS, NOT_SUPPORTED } from "./contests";
import { DEEP_CONTESTS, type Contest } from "@/utils/contests";

/** A chain that answers for the contest's markets, with one of them bent. */
const [contest] = CONTESTS;
const block = { number: 1n, timestamp: BigInt(Date.parse("2026-12-20T00:00:00Z") / 1000) };
const other = "0x00000000000000000000000000000000000000bb";
const market = ({ address, title }: (typeof ZCASH_Q4_MARKETS)[number]) => ({
  id: address as string,
  marketName: `Will ${title} be approved?`,
  collateralToken: contest.collateral.address as string,
  parentMarket: { id: "0x0000000000000000000000000000000000000000" },
  outcomes: ["Yes", "No", "Invalid result"],
  wrappedTokens: [1, 2, 3].map((n) => `${address.slice(0, -1)}${n}`),
  payoutReported: false,
  payoutNumerators: [0n, 0n, 0n],
  questions: [{ finalize_ts: 0, is_pending_arbitration: false, opening_ts: 1 }],
});
const read = (bend: Partial<ReturnType<typeof market>> = {}) => {
  const markets = ZCASH_Q4_MARKETS.map(market);
  Object.assign(markets[7], bend);
  const client = { multicall: async () => markets };
  return readMarkets({ info: CHAINS[10], client } as unknown as Chain, contest, block);
};

it("has something to say about every contest that is open on the site", () => {
  const open = (DEEP_CONTESTS as readonly Contest[]).filter((c) => !c.finished && !c.incorrect).map((c) => c.id);
  const known = [...CONTESTS.map((c) => c.id), ...Object.keys(NOT_SUPPORTED)];
  expect(open.filter((id) => !known.includes(id))).toEqual([]);
});

it("takes the contest's own markets", async () => {
  expect(await read()).toHaveLength(55);
});

it.each([
  ["another market", { id: other }, /another address/],
  ["a market about something else", { marketName: "Will it rain?" }, /is named "Will it rain\?"/],
  ["a market paid in another token", { collateralToken: other }, /paid in another token/],
  ["a market inside another one", { parentMarket: { id: other } }, /belongs to another market/],
  ["a market with other outcomes", { outcomes: ["No", "Yes", "Invalid result"] }, /not a Yes\/No market/],
])("refuses %s", async (_, bend, message) => {
  await expect(read(bend)).rejects.toThrow(message);
});

it("closes on the first answer, arbitration or result, and at the closing time", async () => {
  const why = async (bend: Partial<ReturnType<typeof market>>, time = block.timestamp) => closedReason(contest, await read(bend), time);
  const question = { finalize_ts: 0, is_pending_arbitration: false, opening_ts: 1 };
  expect(await why({})).toBeUndefined();
  expect(await why({ questions: [{ ...question, finalize_ts: 5 }] })).toMatch(/already have an answer/);
  expect(await why({ questions: [{ ...question, is_pending_arbitration: true }] })).toMatch(/already have an answer/);
  expect(await why({ payoutReported: true })).toMatch(/already resolved/);
  const closes = BigInt(Date.parse("2026-12-29T20:00:00Z") / 1000);
  expect(await why({}, closes - 1n)).toBeUndefined();
  expect(await why({}, closes)).toMatch(/closed on/);
});

it("refuses a pool type it does not know, before it asks the chain anything", async () => {
  const unknown = { ...contest, pool: "uniswap-v4-hook" } as never;
  await expect(readPools({} as Chain, unknown, [] as Market[], block)).rejects.toThrow(/"uniswap-v4-hook" pools, a type this script does not know/);
});
