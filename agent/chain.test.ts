// @vitest-environment node
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { BaseError, ContractFunctionRevertedError, createPublicClient, custom, HttpRequestError } from "viem";
import { expect, it, vi } from "vitest";
import { ZCASH_Q4_MARKETS } from "@/utils/zcashQ4Markets";
import { ask, closedReason, connect, isNoPool, quoterAt, readMarkets, readPools, type Chain, type Market, type Pools } from "./chain";
import { CHAINS } from "./chains";
import { CONTESTS, NOT_SUPPORTED } from "./contests";
import { DEEP_CONTESTS, type Contest } from "@/utils/contests";
import { Stop } from "./text";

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

/** A node that says how it answers each request, and how many it had at once. */
async function nodeThat(answer: (n: number) => { status?: number; retryAfter?: string; hang?: boolean; after?: number }) {
  const seen = { all: 0, now: 0, most: 0 };
  const server = createServer((request, response) => {
    let body = "";
    seen.most = Math.max(seen.most, ++seen.now);
    request.on("data", (part) => (body += part));
    request.on("end", async () => {
      const { status = 200, retryAfter, hang, after = 20 } = answer(++seen.all);
      if (hang) return void seen.now--;
      await new Promise((resolve) => setTimeout(resolve, after));
      seen.now--;
      const { id, method } = JSON.parse(body);
      response.writeHead(status, { "content-type": "application/json", ...(retryAfter && { "retry-after": retryAfter }) });
      response.end(JSON.stringify(status === 200 ? { jsonrpc: "2.0", id, result: method === "eth_chainId" ? "0xa" : "0x7" } : { jsonrpc: "2.0", id, error: { code: -32016, message: "too many" } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => (server.closeAllConnections(), server.close()) };
}
const askFor = (chain: Chain, n: number) =>
  Promise.all(Array.from({ length: n }, (_, i) => chain.client.getBalance({ address: `0x${String(i).padStart(40, "0")}` })));

it("never has more than 12 requests under way, and gets an answer to all of them", async () => {
  const node = await nodeThat(() => ({}));
  const chain = await connect(10, node.url);
  expect(await askFor(chain, 100)).toEqual(Array(100).fill(7n));
  node.stop();
  expect(node.seen).toMatchObject({ all: 101, most: 12 });
});

it("goes on within seconds when a node had too many requests, however long it asks to wait", async () => {
  const node = await nodeThat((n) => (n > 1 && n < 14 ? { status: 429, retryAfter: "3600" } : {}));
  const chain = await connect(10, node.url);
  const start = Date.now();
  expect(await askFor(chain, 30)).toEqual(Array(30).fill(7n));
  node.stop();
  expect(Date.now() - start).toBeLessThan(8_000);
}, 15_000);

it.concurrent("sits out a node that refuses everything for longer than one round of tries", async ({ expect }) => {
  const node = await nodeThat((n) => (n > 1 && n < 10 ? { status: 429 } : {}));
  const chain = await connect(10, node.url);
  expect(await askFor(chain, 1)).toEqual([7n]);
  node.stop();
}, 25_000);

it.concurrent("gives up on a node that goes on refusing, and sooner on whatever is asked after that", async ({ expect }) => {
  const node = await nodeThat((n) => (n > 1 ? { status: 429 } : {}));
  const chain = await connect(10, node.url, { timeout: 1_000, retryCount: 2 });
  await expect(askFor(chain, 1)).rejects.toThrow();
  expect(node.seen.all).toBe(1 + 3 + 2 + 2); // connecting, a round of tries, and two shorter ones
  const start = Date.now();
  await expect(askFor(chain, 1)).rejects.toThrow();
  expect(node.seen.all).toBe(8 + 3); // one round
  expect(Date.now() - start).toBeLessThan(6_500); // 2 and 3 seconds, not 5 and 5
  node.stop();
}, 25_000);

it.concurrent("starts no other round of tries once a request was refused for long enough", async ({ expect }) => {
  const node = await nodeThat((n) => (n > 1 ? { status: 429 } : {}));
  const chain = await connect(10, node.url, { timeout: 1_000, retryCount: 2, refusedFor: 1_500 });
  await expect(askFor(chain, 1)).rejects.toThrow();
  node.stop();
  expect(node.seen.all).toBe(1 + 3);
}, 15_000);

it.concurrent("waits a little longer after each refusal in a row, never twice as long each time", async ({ expect }) => {
  const node = await nodeThat((n) => ((n > 1 && n < 7) || n === 8 ? { status: 429 } : {}));
  const chain = await connect(10, node.url);
  const start = Date.now();
  await askFor(chain, 1); // refused five times: 1, 1, 2, 2 and 3 seconds
  expect(Date.now() - start).toBeGreaterThan(8_500);
  expect(Date.now() - start).toBeLessThan(11_000);
  const again = Date.now();
  await askFor(chain, 1); // refused once, after an answer: 1 second again
  node.stop();
  expect(Date.now() - again).toBeLessThan(2_000);
}, 20_000);

const short = { timeout: 400, retryCount: 6, lostAfter: 1_500 };
const seconds = async (work: Promise<unknown>) => {
  const start = Date.now();
  const error = await work.then(() => undefined, (e: Error) => e);
  return { error, took: (Date.now() - start) / 1000 };
};

it.concurrent.each([
  ["hangs", { retryAfter: undefined, hang: true }, /has not answered for 2 seconds. Nothing was sent/],
  ["refuses", { status: 429 }, /had too many requests, and takes no more for now. Nothing was sent/],
])("ends a command that only reads soon after the node %s for good, however much is still to be asked", async (_, bad, message) => {
  let isBack = false;
  const node = await nodeThat((n) => (n > 5 && !isBack ? bad : {}));
  const chain = await connect(10, node.url, short);
  expect(await askFor(chain, 4)).toEqual(Array(4).fill(7n));
  const first = await seconds(ask("the prices", () => askFor(chain, 40)));
  expect(first.error?.message).toMatch(message);
  expect(first.took).toBeGreaterThan(1.3);
  expect(first.took).toBeLessThan(2.2);
  // Also if the node is back by then: a plan with a hole in the middle is not wanted
  isBack = true;
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  const next = await seconds(ask("the fees", () => askFor(chain, 40)));
  expect(next.error).toBe(chain.lost());
  expect(next.took).toBeLessThan(0.2);
  node.stop();
}, 15_000);

it.concurrent("does not give up on a node that is slow but answers, or while nothing is asked", async ({ expect }) => {
  const node = await nodeThat((n) => (n > 1 ? { after: 300 } : {}));
  const chain = await connect(10, node.url, { ...short, lostAfter: 2_000 });
  await new Promise((resolve) => setTimeout(resolve, 2_200));
  const start = Date.now();
  expect(await askFor(chain, 150)).toEqual(Array(150).fill(7n));
  expect(Date.now() - start).toBeGreaterThan(3_000); // longer than it would wait without an answer
  expect(chain.lost()).toBeUndefined();
  node.stop();
}, 25_000);

it.concurrent("never ends a run this way", async ({ expect }) => {
  const node = await nodeThat((n) => (n > 1 && n < 7 ? { status: 503 } : {}));
  const chain = await connect(10, node.url, { timeout: 400, retryCount: 6 });
  expect(await askFor(chain, 1)).toEqual([7n]); // after 6 seconds without an answer
  expect(chain.lost()).toBeUndefined();
  node.stop();
}, 25_000);

it("ends with the message of a lost node, also where the library wrapped it", async () => {
  const end = new Stop("The node has not answered for 40 seconds.");
  const wrapped = new BaseError("The contract function failed.", { cause: new BaseError("Request failed.", { cause: end }) });
  await expect(ask("the prices", () => Promise.reject(wrapped))).rejects.toBe(end);
});

it("says that the node had too many requests, in words", async () => {
  const error = new HttpRequestError({ url: "http://node", status: 429 });
  await expect(ask("the prices", () => Promise.reject(error))).rejects.toThrow("The node did not give a usable answer (the prices): it had too many requests, and takes no more for now. Wait a minute and run the same command again.");
});

/** Asks for one price. Together with others the node fails with `together`; alone it gives an answer. */
const priceAfter = async (together: Error, answers = true) => {
  const [token, collateral] = [market(ZCASH_Q4_MARKETS[0]).wrappedTokens[0].toLowerCase(), contest.collateral.address] as const;
  const readContract = vi.fn(async ({ gas }: { gas?: bigint }) => {
    if (gas === undefined) throw together;
    return [5n * 10n ** 17n, 2n ** 96n, 0, 100_000n];
  });
  const pools = { open: { [token]: [{ token, collateral, fee: contest.poolFee, tick: 0, liquidity: 1n }] }, site: {} } as unknown as Pools;
  const quote = quoterAt({ info: CHAINS[10], quoter: { readContract }, answers: async () => answers } as unknown as Chain, contest, pools, block);
  const asToken = (address: string) => ({ address, symbol: "", decimals: 18 }) as never;
  const result = await quote("1", asToken(token), asToken(collateral), "sell").catch((error: Error) => error);
  return { result, asked: readContract.mock.calls.length };
};

it("asks for a price alone when the request it shared failed, and only then", async () => {
  expect(await priceAfter(new Error("connection cut"))).toMatchObject({ result: { value: 5n * 10n ** 17n }, asked: 2 });
  // The node gave nothing since, so it is not this one price
  expect(await priceAfter(new Error("connection cut"), false)).toMatchObject({ result: { message: "connection cut" }, asked: 1 });
  // It has enough to do
  expect((await priceAfter(new HttpRequestError({ url: "http://node", status: 429 }))).asked).toBe(1);
  // As before: a refusal counts only once it was asked alone
  const refused = await priceAfter(new ContractFunctionRevertedError({ abi: [], functionName: "quote" }), false);
  expect(refused.asked).toBe(2);
  expect(isNoPool(refused.result)).toBe(false);
});

it.each([
  ["a refusal without a reason", { code: 3, message: "execution reverted", data: "0x" }, true],
  ["a refusal that a node gives no data for", { code: 3, message: "execution reverted" }, true],
  ["a refusal with a reason", { code: 3, message: "execution reverted: SPL", data: `0x08c379a0${"20".padStart(64, "0")}${"3".padStart(64, "0")}${"53504c".padEnd(64, "0")}` }, true],
  ["a refusal under a general code", { code: -32603, message: "execution reverted" }, true],
  ["a node with a fault of its own", { code: -32603, message: "Internal error" }, false],
  ["a node that is too busy", { code: -32005, message: "limit exceeded" }, false],
])("reads the node's own words: %s", async (_, answer, isRefused) => {
  const request = async () => {
    throw Object.assign(new Error(answer.message), answer);
  };
  const [token, collateral] = [market(ZCASH_Q4_MARKETS[0]).wrappedTokens[0].toLowerCase(), contest.collateral.address] as const;
  const pools = { open: { [token]: [{ token, collateral, fee: contest.poolFee, tick: 0, liquidity: 1n }] }, site: {} } as unknown as Pools;
  const quoter = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) });
  const quote = quoterAt({ info: CHAINS[10], quoter, answers: async () => true } as unknown as Chain, contest, pools, block);
  const asToken = (address: string) => ({ address, symbol: "", decimals: 18 }) as never;
  const error = await quote("1", asToken(token), asToken(collateral), "sell").catch((e: unknown) => e);
  expect(isNoPool(error)).toBe(isRefused);
});

it("gives a price up that also failed alone for long, so that it can't use up the time of the others", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const [token, collateral] = [market(ZCASH_Q4_MARKETS[0]).wrappedTokens[0].toLowerCase(), contest.collateral.address] as const;
  const pools = { open: { [token]: [{ token, collateral, fee: contest.poolFee, tick: 0, liquidity: 1n }] }, site: {} } as unknown as Pools;
  const asToken = (address: string) => ({ address, symbol: "", decimals: 18 }) as never;
  const askedWhenEachTryTakes = async (ms: number) => {
    const readContract = vi.fn(async () => {
      vi.setSystemTime(Date.now() + ms);
      throw new Error("connection cut");
    });
    const quote = quoterAt({ info: CHAINS[10], quoter: { readContract }, answers: async () => true } as unknown as Chain, contest, pools, block);
    for (let round = 0; round < 3; round++) await expect(quote("1", asToken(token), asToken(collateral), "sell")).rejects.toThrow("connection cut");
    return readContract.mock.calls.length;
  };
  try {
    expect(await askedWhenEachTryTakes(25_000)).toBe(2);
    expect(await askedWhenEachTryTakes(100)).toBe(6); // a short trouble: every round asks again
  } finally {
    vi.useRealTimers();
  }
});

it.concurrent("knows a node that answers from one that is gone, with one small question for all who want to know", async ({ expect }) => {
  let isGone = false;
  const node = await nodeThat(() => ({ hang: isGone }));
  const chain = await connect(10, node.url, short);
  expect(await chain.answers(Date.now() - 5_000)).toBe(true);
  expect(node.seen.all).toBe(1); // it had just answered
  await new Promise((resolve) => setTimeout(resolve, 5));
  const all = (since: number) => Promise.all(Array.from({ length: 20 }, () => chain.answers(since)));
  expect(await all(Date.now())).toEqual(Array(20).fill(true));
  expect(node.seen.all).toBe(2);
  isGone = true;
  expect(await all(Date.now() + 1)).toEqual(Array(20).fill(false));
  node.stop();
}, 15_000);
