import { beforeEach, describe, expect, it, vi } from "vitest";
import { SwapMath, TickMath } from "@uniswap/v3-sdk";
import { print, type DocumentNode } from "graphql";
import { BaseError, ContractFunctionRevertedError, decodeFunctionData, formatUnits, parseAbi, parseUnits, type Address, type Hex } from "viem";

/**
 * A whole run on pools of its own: the prices as the site's function answers them, the sizes the app
 * works out, the quotes, and the calls it sends. Only the outside services are stand-ins, and all
 * work on the same pools with Uniswap's own arithmetic: the index, which gives 100 ticks in the order
 * of their names unless it is asked for more, and never more than 1,000, the quoter, and the trade wallet.
 */

const outside = vi.hoisted(() => ({
  query: null as unknown as (q: unknown) => Promise<unknown>,
  read: null as unknown as (call: unknown) => Promise<unknown>,
  zcash: [] as unknown[],
  send: null as unknown as (batches: unknown) => Promise<unknown>,
  toasts: [] as string[],
}));
vi.mock("@/config/apollo", () => ({ UniswapGraphQLClient: { query: (q: unknown) => outside.query(q) } }));
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@wagmi/core", async (real) => ({
  ...(await real<object>()),
  readContract: (_: unknown, call: unknown) => outside.read(call),
}));
vi.mock("@/lib/toastify", () => ({
  toastifyBatchTxSessionKey: (_: unknown, batches: unknown) => outside.send(batches),
  toastSuccess: ({ subtitle }: { subtitle: string }) => void outside.toasts.push(subtitle),
}));
vi.mock("@/lib/on-chain/sessionKey", () => ({ withdrawFundSessionKey: async () => {}, withRunLock: (f: unknown) => f }));
vi.mock("../../../netlify/functions/utils/zcashOnChain", () => ({
  fetchZcashMarketsOnChain: async () => outside.zcash,
}));

import zcashData from "../../../netlify/functions/get-zcash-markets-data";
import { serveOriginalityOnChainData } from "../../../netlify/functions/utils/originalityOnChainData";
import { executeOriginalityStrategy } from "@/hooks/useExecuteOriginalityStrategy";
import { executeZcashStrategy } from "@/hooks/useExecuteZcashStrategy";
import { toRows as toOriginalityRows } from "@/hooks/useProcessOriginalityPredictions";
import { zcashRows as toZcashRows } from "./zcashRows";
import type { CallBatchesInput } from "@/types";
import { unconfirmedBatch } from "@/utils/errors";
import { CHAIN_ID, UNISWAP_ROUTER_ADDRESSES } from "@/utils/constants";
import { ZCASH_ROUNDS } from "@/utils/zcashRounds";

// --- pools -------------------------------------------------------------------------------------

const CASH: Address = "0xcc000000000000000000000000000000000000cc";
const ACCOUNT: Address = "0x00000000000000000000000000000000000000aa";
const token = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const ONE = 10n ** 18n;

interface Position {
  from: number;
  to: number;
  liquidity: bigint;
}
interface Pool {
  token: Address;
  fee: number;
  price: number; // collateral per outcome token
  positions: Position[];
}
let pools: Pool[] = [];

// Every outcome token here sorts before the collateral, so a pool's price is the outcome's
const tickOf = (price: number) => Math.floor(Math.log(price) / Math.log(1.0001));
const netTicks = ({ positions }: Pool) => {
  const net = new Map<number, bigint>();
  for (const { from, to, liquidity } of positions) {
    net.set(from, (net.get(from) ?? 0n) + liquidity);
    net.set(to, (net.get(to) ?? 0n) - liquidity);
  }
  return [...net].sort(([a], [b]) => a - b);
};
const liquidityAt = (pool: Pool, tick: number) =>
  pool.positions.reduce((sum, p) => (p.from <= tick && tick < p.to ? sum + p.liquidity : sum), 0n);
const big = (value: { toString(): string }) => BigInt(value.toString());
const jsbi = (value: bigint) => {
  // The SDK's own number type, whatever copy of it the SDK uses
  const zero = TickMath.getSqrtRatioAtTick(0);
  return (zero.constructor as unknown as { BigInt(v: string): typeof zero }).BigInt(value.toString());
};

/** Uniswap's own steps, one range at a time. */
const swap = (pool: Pool, action: "buy" | "sell", amountIn: bigint, limit = 0n) => {
  const up = action === "buy";
  const isPast = (at: bigint) => limit > 0n && (up ? at >= limit : at <= limit);
  let tick = tickOf(pool.price);
  let root = TickMath.getSqrtRatioAtTick(tick);
  let left = amountIn;
  let out = 0n;
  if (isPast(big(root))) {
    throw new BaseError("", { cause: new ContractFunctionRevertedError({ abi: [], functionName: "quoteExactInputSingle" }) });
  }
  const edges = netTicks(pool).map(([at]) => at);
  const stops = up ? [...edges.filter((at) => at > tick), 887272] : [...edges.filter((at) => at <= tick).reverse(), -887272];
  for (const stop of stops) {
    const edge = TickMath.getSqrtRatioAtTick(stop);
    const [next, used, got, fee] = SwapMath.computeSwapStep(
      root,
      isPast(big(edge)) ? jsbi(limit) : edge,
      jsbi(liquidityAt(pool, tick)),
      jsbi(left),
      pool.fee,
    );
    root = next;
    left -= big(used) + big(fee);
    out += big(got);
    if (left <= 0n || isPast(big(root))) break;
    tick = up ? stop : stop - 1;
  }
  return { out, root: big(root), used: amountIn - left };
};

const answerQuery = async ({ query, variables }: { query: unknown; variables: Record<string, never> }) => {
  const text = print(query as DocumentNode);
  const most = Math.min(1000, Number(/ticks\(first: (\d+)/.exec(text)?.[1] ?? 100));
  const ticksOf = (pool: Pool) => {
    const ticks = netTicks(pool).map(([tickIdx, net]) => ({ tickIdx: String(tickIdx), liquidityNet: String(net) }));
    return /ticks\([^)]*orderBy: tickIdx/.test(text) ? ticks : ticks.sort((a, b) => (a.tickIdx < b.tickIdx ? -1 : 1));
  };
  const { pool: id, after, where } = variables as unknown as {
    pool?: string;
    after?: string;
    where: { or: { token0: string; feeTier?: string }[] };
  };
  if (id !== undefined) {
    const rest = ticksOf(pools[Number(id)]).filter(({ tickIdx }) => Number(tickIdx) > Number(after));
    return { data: { ticks: rest.slice(0, most) } };
  }
  return {
    data: {
      _meta: { block: { timestamp: Math.floor(Date.now() / 1000) } },
      pools: pools.flatMap((pool, i) => {
        const asked = where.or.some(
          (pair) => pair.token0 === pool.token && (!pair.feeTier || Number(pair.feeTier) === pool.fee),
        );
        const tick = tickOf(pool.price);
        return asked
          ? [
              {
                id: String(i),
                feeTier: String(pool.fee),
                liquidity: String(liquidityAt(pool, tick)),
                tick: String(tick),
                ticks: ticksOf(pool).slice(0, most),
                token0: { id: pool.token },
                token1: { id: CASH },
              },
            ]
          : [];
      }),
    },
  };
};

const answerQuote = async ({ args }: { args: [{ tokenIn: Address; tokenOut: Address; amountIn: bigint; fee: number; sqrtPriceLimitX96: bigint }] }) => {
  const [{ tokenIn, tokenOut, amountIn, fee, sqrtPriceLimitX96 }] = args;
  const action = tokenIn === CASH ? "buy" : "sell";
  const pool = pools.find((p) => p.fee === fee && p.token === (action === "buy" ? tokenOut : tokenIn));
  if (!pool) throw new Error("no pool");
  const { out, root } = swap(pool, action, amountIn, sqrtPriceLimitX96);
  return [out, root, 0, 0n];
};

const callAbi = parseAbi([
  "function approve(address spender, uint256 amount)",
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96))",
  "function splitPosition(address collateralToken, address market, uint256 amount)",
]);
/**
 * The trade wallet: makes the swaps it is sent, which move the pools, and notes the sets it mints and
 * what the router may still take. A swap the router would refuse is left out, as on the site.
 */
const playBatches = async (batches: CallBatchesInput) => {
  sent.push(...batches.map(({ calls }) => calls as { to: Address; data: Hex }[]));
  let executedCalls = 0;
  for (const { to, data } of batches.flatMap(({ calls }) => calls) as { to: Address; data: Hex }[]) {
    executedCalls++;
    const call = decodeFunctionData({ abi: callAbi, data });
    if (call.functionName === "approve") {
      if (call.args[0] === UNISWAP_ROUTER_ADDRESSES[CHAIN_ID]) allowed.set(to.toLowerCase(), call.args[1]);
      continue;
    }
    if (call.functionName === "splitPosition") {
      const [, market, amount] = call.args;
      minted.set(market.toLowerCase(), Number(formatUnits(amount, 18)));
      continue;
    }
    const [{ tokenIn, tokenOut, fee, amountIn, amountOutMinimum, sqrtPriceLimitX96 }] = call.args;
    const action = tokenIn.toLowerCase() === CASH ? "buy" : "sell";
    const outcome = (action === "buy" ? tokenOut : tokenIn).toLowerCase() as Address;
    const pool = pools.find((p) => p.fee === fee && p.token === outcome)!;
    const { out, root, used } = swap(pool, action, amountIn, sqrtPriceLimitX96);
    if (out < amountOutMinimum) continue;
    allowed.set(tokenIn.toLowerCase(), allowed.get(tokenIn.toLowerCase())! - used);
    pools = pools.map((p) => (p === pool ? { ...p, price: (Number(root) / 2 ** 96) ** 2 } : p));
    trades.push({ outcome, action, size: Number(formatUnits(used, 18)), got: Number(formatUnits(out, 18)) });
  }
  return { status: true, executedCalls, prunedCalls: 0, notSold: [], completedBatches: batches.length };
};
let trades: { outcome: Address; action: "buy" | "sell"; size: number; got: number }[] = [];
let minted = new Map<string, number>();
const allowed = new Map<string, bigint>();
let sent: { to: Address; data: Hex }[][] = [];

/** As a contest is seeded: one wide position. */
const seeded = (outcome: Address, price: number, depth = 200n): Pool => ({
  token: outcome,
  fee: 100,
  price,
  positions: [{ from: -39000, to: -200, liquidity: depth * ONE }],
});
/** Another pool of the same pair, deeper than the contest's own. */
const other = (outcome: Address, price: number): Pool => {
  const at = Math.floor(tickOf(price) / 10) * 10;
  return { token: outcome, fee: 500, price, positions: [{ from: at, to: at + 10, liquidity: 10_000n * ONE }] };
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  pools = [];
  trades = [];
  minted = new Map();
  allowed.clear();
  sent = [];
  outside.toasts = [];
  outside.send = playBatches as never;
  outside.query = answerQuery as never;
  outside.read = answerQuote as never;
});

// --- the two kinds of run ----------------------------------------------------------------------

const ballot = ZCASH_ROUNDS["zcash-q4"].markets;
interface Plan {
  /** The person's number per market, by its place. */
  numbers: Record<number, number>;
  held?: Record<number, { yes?: number; no?: number }>;
  amount: number;
  /** What happens on chain between the read prices and the quotes. */
  meanwhile?: () => void;
}
const units = (n: number) => parseUnits(String(n), 18);
const market = (n: number) => token(0x9000 + n);
const status = { marketStatus: "open" };

const balancesOf = (held: Plan["held"], yes: (n: number) => Address, no: (n: number) => Address) =>
  Object.fromEntries(
    Object.entries(held ?? {}).flatMap(([n, held]) => [
      [yes(Number(n)), units(held.yes ?? 0)],
      [no(Number(n)), units(held.no ?? 0)],
    ]),
  );
const answerOf = async (response: Promise<Response>) => {
  const data = await (await response).json();
  expect(data.error).toBeUndefined();
  return data;
};

const contests = {
  "Yes/No markets": {
    yes: (n: number) => token(0x100 + n * 16),
    no: (n: number) => token(0x101 + n * 16),
    nameOf: (n: number) => ballot[n].title,
    async run({ numbers, held, amount, meanwhile }: Plan) {
      outside.zcash = ballot.map((_, n) => ({
        ...status,
        id: market(n),
        wrappedTokens: [this.yes(n), this.no(n), token(0x102 + n * 16)],
        collateralToken: CASH,
      }));
      const readRows = async () => {
        const data = await answerOf(zcashData(new Request("https://deep.test/?round=zcash-q4&fresh=1")));
        const mine = Object.entries(numbers).map(([n, probability]) => ({ project: ballot[Number(n)].title, probability }));
        const rows = toZcashRows(
          data,
          Object.fromEntries(mine.map((row) => [row.project.toLowerCase(), row as never])),
          balancesOf(held, this.yes, this.no),
          "zcash-q4",
        );
        meanwhile?.();
        return rows;
      };
      return executeZcashStrategy({ amount: String(amount), readRows, tradeExecutor: ACCOUNT, onStateChange: () => {} } as never);
    },
  },
  "Up/Down markets": {
    yes: (n: number) => token(0x5001 + n * 16),
    no: (n: number) => token(0x5000 + n * 16),
    nameOf: (n: number) => `org/repo-${n}`,
    async run({ numbers, held, amount, meanwhile }: Plan) {
      const marketList = Array.from({ length: 45 }, (_, n) => n).map((n) => ({ repo: this.nameOf(n), address: market(n) }));
      const readRows = async () => {
        const data = await answerOf(
          serveOriginalityOnChainData(new Request("https://deep.test/?fresh=1"), {
            marketList,
            fetchParent: async () => ({ ...status, wrappedTokens: [] }) as never,
            fetchMarkets: async () =>
              marketList.map(({ address }, n) => ({
                ...status,
                id: address,
                wrappedTokens: [this.no(n), this.yes(n), token(0x5002 + n * 16)],
                collateralToken: CASH,
                parentOutcome: 0,
              })) as never,
          }),
        );
        const mine = Object.entries(numbers).map(([n, originality]) => ({ repo: this.nameOf(Number(n)), originality }));
        const rows = toOriginalityRows(
          data,
          Object.fromEntries(mine.map((row) => [row.repo, row as never])),
          balancesOf(held, this.yes, this.no),
        );
        meanwhile?.();
        return rows;
      };
      return executeOriginalityStrategy({
        amount: String(amount),
        readRows,
        tradeExecutor: ACCOUNT,
        parentMarketId: token(0x7000),
        parentInvalidToken: token(0x7001),
        onStateChange: () => {},
      } as never);
    },
  },
};

const priceOf = (outcome: Address) => pools.find((p) => p.token === outcome && p.fee === 100)!.price;

describe.each(Object.entries(contests))("a run on %s", (_, contest) => {
  const { yes, no } = contest;
  const run = async (plan: Plan) => {
    trades = [];
    minted = new Map();
    const result = await contest.run(plan).catch((error: Error) => ({ stopped: error.message }));
    return { trades, sets: (n: number) => minted.get(market(n)) ?? 0, ...result };
  };
  type Ran = Awaited<ReturnType<typeof run>>;
  const heldBack = (ran: Ran) => ("heldBackMarkets" in ran ? ran.heldBackMarkets : []);
  const tradesOn = (...markets: number[]) => trades.filter(({ outcome }) => markets.some((n) => [yes(n), no(n)].includes(outcome)));
  /** What was sold of a side beyond the tokens the run minted itself. */
  const soldOfHolding = (ran: Ran, n: number, outcome: Address) =>
    trades.filter((t) => t.outcome === outcome && t.action === "sell").reduce((sum, { size }) => sum + size, 0) - ran.sets(n);

  describe("uses one pool per pair", () => {
    it.each([0.01, 0.97, 1e6])("trades the same with another pool of the pair at %s", async (price) => {
      const plan = { numbers: { 0: 0.6 }, held: { 0: { no: 30 } }, amount: 20 };
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.5)];
      await run(plan);
      const alone = trades;
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.5), other(yes(0), price)];
      await run(plan);
      expect(alone.length).toBeGreaterThan(0);
      expect(trades).toEqual(alone);
    });

    it("keeps a holding that is priced under the number", async () => {
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.47), other(yes(0), 1e6)];
      const ran = await run({ numbers: { 0: 0.05 }, held: { 0: { no: 100 } }, amount: 0 });
      expect(soldOfHolding(ran, 0, no(0))).toBeLessThanOrEqual(0);
    });
  });

  describe("reads all ticks", () => {
    /** A dense step around the price, and narrow positions far from it on both sides that fill the first list. */
    const crowded = (n: number): Pool => {
      const pool = seeded(yes(0), 0.5);
      const at = tickOf(0.5);
      const narrow = [
        ...Array.from({ length: n }, (_, i) => ({ from: -38000 + 3 * i, to: -37999 + 3 * i, liquidity: 10n ** 6n })),
        ...Array.from({ length: 60 }, (_, i) => ({ from: -1000 - 3 * i, to: -999 - 3 * i, liquidity: 10n ** 6n })),
      ];
      return { ...pool, positions: [{ from: at, to: at + 1, liquidity: 100_000n * ONE }, ...narrow, ...pool.positions] };
    };

    it.each([60, 700, 3000])("stops at the number behind %i narrow positions", async (n) => {
      pools = [crowded(n), seeded(no(0), 0.39)];
      const ran = await run({ numbers: { 0: 0.6 }, amount: 60 });
      expect(tradesOn(0).some(({ outcome, action }) => outcome === yes(0) && action === "buy")).toBe(true);
      expect(priceOf(yes(0))).toBeLessThan(0.602);
      expect(heldBack(ran)).toEqual([]);
    });

    it("makes no trade from a list too long to read, and names the market", async () => {
      pools = [crowded(5500), seeded(no(0), 0.5), seeded(yes(1), 0.5), seeded(no(1), 0.5)];
      const ran = await run({ numbers: { 0: 0.6, 1: 0.6 }, amount: 30 });
      expect(heldBack(ran)).toEqual([contest.nameOf(0)]);
      expect(tradesOn(0)).toEqual([]);
      expect(tradesOn(1).length).toBeGreaterThan(0);
    });
  });

  describe("where both sides together cost more than 1.02", () => {
    it("sells only the sets it mints, and they bring back more than they cost", async () => {
      pools = [seeded(yes(0), 0.75), seeded(no(0), 0.47)];
      const ran = await run({ numbers: { 0: 0.5 }, held: { 0: { no: 5 } }, amount: 50 });
      expect(ran.sets(0)).toBeGreaterThan(1);
      expect(trades.map(({ outcome, action }) => [action, outcome])).toEqual([["sell", yes(0)], ["sell", no(0)]]);
      for (const { size } of trades) expect(size).toBeCloseTo(ran.sets(0), 9);
      expect(trades[0].got + trades[1].got).toBeGreaterThan(ran.sets(0));
    });

    it("never sells a holding below the number", async () => {
      pools = [seeded(yes(0), 0.97), seeded(no(0), 0.47)];
      const ran = await run({ numbers: { 0: 0.05 }, held: { 0: { no: 100 } }, amount: 20 });
      expect(trades.length).toBeGreaterThan(0);
      expect(soldOfHolding(ran, 0, no(0))).toBeLessThanOrEqual(1e-9);
    });

    it("leaves a market without a number alone", async () => {
      pools = [seeded(yes(0), 0.97), seeded(no(0), 0.47), seeded(yes(1), 0.5), seeded(no(1), 0.5)];
      const ran = await run({ numbers: { 1: 0.6 }, held: { 0: { no: 100, yes: 100 } }, amount: 20 });
      expect(tradesOn(1).length).toBeGreaterThan(0);
      expect(tradesOn(0)).toEqual([]);
      expect(ran.sets(0)).toBe(0);
    });

    it("sells no sets that would bring back less than they cost", async () => {
      pools = [seeded(yes(0), 0.75), seeded(no(0), 0.47), seeded(yes(1), 0.5), seeded(no(1), 0.5)];
      await run({
        numbers: { 0: 0.74, 1: 0.6 },
        amount: 40,
        meanwhile: () => (pools = [seeded(yes(0), 0.5), ...pools.slice(1)]),
      });
      expect(tradesOn(1).length).toBeGreaterThan(0);
      expect(tradesOn(0).filter(({ outcome, action }) => outcome === yes(0) && action === "sell")).toEqual([]);
    });
  });

  describe("bounds each trade by the person's number", () => {
    /** Market 0's Yes pool has much more room when its price is read than when it is traded on. */
    const deepThenNot = () => {
      pools = [seeded(yes(0), 0.5, 5000n), seeded(no(0), 0.5), seeded(yes(1), 0.5), seeded(no(1), 0.5)];
      return { meanwhile: () => void (pools = [seeded(yes(0), 0.5), ...pools.slice(1)]) };
    };

    it("holds back a buy the pool no longer has room for, and names the market", async () => {
      const ran = await run({ numbers: { 0: 0.6, 1: 0.6 }, amount: 120, ...deepThenNot() });
      expect(heldBack(ran)).toEqual([contest.nameOf(0)]);
      expect(tradesOn(0)).toEqual([]);
      expect(tradesOn(1).length).toBeGreaterThan(0);
    });

    it("holds back a sale the pool no longer has room for, and names the market", async () => {
      const ran = await run({ numbers: { 0: 0.4, 1: 0.6 }, held: { 0: { yes: 500 } }, amount: 20, ...deepThenNot() });
      expect(heldBack(ran)).toEqual([contest.nameOf(0)]);
      expect(tradesOn(0)).toEqual([]);
      expect(tradesOn(1).length).toBeGreaterThan(0);
    });

    it("ends as done when only the sale from balance had something to do", async () => {
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.7)];
      const ran = await run({ numbers: { 0: 0.3 }, held: { 0: { yes: 500 } }, amount: 0 });
      expect(trades.map(({ outcome, action }) => [action, outcome])).toEqual([["sell", yes(0)]]);
      expect(ran).toMatchObject({ status: true, salesOnly: true, heldBackMarkets: [], skippedMarkets: [] });
      expect("stopped" in ran).toBe(false);
      expect(outside.toasts).toEqual(["Only your own positions were sold. See the dialog."]);
    });

    it.each(["could not be priced", "was held back"])("names the market that %s after such a sale", async (what) => {
      const isHeldBack = what === "was held back";
      // Market 1 only has something to sell, and market 0 only something to buy
      const { meanwhile } = deepThenNot();
      pools = [...pools.slice(0, 2), seeded(yes(1), 0.5), seeded(no(1), 0.52)];
      const after = pools.slice(2);
      if (!isHeldBack)
        outside.read = async (call: unknown) => {
          const [{ tokenIn, tokenOut }] = (call as { args: [{ tokenIn: Address; tokenOut: Address }] }).args;
          if ([tokenIn, tokenOut].some((t) => [yes(0), no(0)].includes(t.toLowerCase() as Address))) throw new Error("HTTP request failed");
          return answerQuote(call as never);
        };
      const ran = await run({
        numbers: { 0: 0.6, 1: 0.48 },
        held: { 1: { yes: 500 } },
        amount: 120,
        meanwhile: isHeldBack ? () => (meanwhile(), (pools = [...pools.slice(0, 2), ...after])) : undefined,
      });
      expect(trades.map(({ outcome, action }) => [action, outcome])).toEqual([["sell", yes(1)]]);
      expect(ran).toMatchObject({
        status: true,
        salesOnly: true,
        skippedMarkets: isHeldBack ? [] : [contest.nameOf(0)],
        heldBackMarkets: isHeldBack ? [contest.nameOf(0)] : [],
      });
      expect(outside.toasts).toEqual([
        expect.stringMatching(/^Only your own positions were sold\. 1 (market|repository) was not traded\. See the dialog\.$/),
      ]);
    });

    it("does not speak of a sale that did not go through", async () => {
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.7)];
      outside.send = async (batches: unknown) => ({
        status: true, executedCalls: 0, prunedCalls: 1, completedBatches: 1,
        notSold: (batches as { calls: { sale?: string }[] }[]).flatMap(({ calls }) => calls.flatMap(({ sale }) => sale ?? [])),
      });
      const ran = await run({ numbers: { 0: 0.3 }, held: { 0: { yes: 500 } }, amount: 0 });
      expect(ran).not.toMatchObject({ salesOnly: true });
      expect((ran as { notSold?: string[] }).notSold ?? []).toContain(`${contest.nameOf(0)} (${contest === contests["Yes/No markets"] ? "YES" : "UP"})`);
    });

    it("says so when that leaves nothing to trade", async () => {
      const ran = await run({ numbers: { 0: 0.4 }, held: { 0: { yes: 500 } }, amount: 20, ...deepThenNot() });
      expect(ran).toMatchObject({ stopped: expect.stringMatching(/^1 (market|repository) was held back/) });
      expect(trades).toEqual([]);
    });

    it("trades to the end of the pool when the number lies past it", async () => {
      pools = [seeded(yes(0), 0.3), seeded(no(0), 0.7)]; // no money above 0.98
      const ran = await run({
        numbers: { 0: 0.005 },
        amount: 4000,
        meanwhile: () => (pools = [pools[0], seeded(no(0), 0.705)]), // so the last of it is asked for
      });
      expect(heldBack(ran)).toEqual([]);
      expect(tradesOn(0).some(({ outcome, action }) => outcome === no(0) && action === "buy")).toBe(true);
      expect(priceOf(no(0))).toBeGreaterThan(1);
    });

    it("stops at the number when the pool has changed since the quote, and keeps the rest of the money", async () => {
      pools = [seeded(yes(0), 0.3), seeded(no(0), 0.7)];
      const plan: Plan = {
        numbers: { 0: 0.005 },
        amount: 4000,
        meanwhile: () => (pools = [pools[0], seeded(no(0), 0.705)]), // so the last of it is asked for
      };
      const start = pools;
      await run(plan);
      const alone = trades;
      const bought = alone.find(({ outcome, action }) => outcome === no(0) && action === "buy")!;
      expect(bought.size).toBeGreaterThan(20);

      pools = start;
      outside.send = ((batches: CallBatchesInput) => {
        const more = { from: tickOf(1.06), to: tickOf(50), liquidity: 5_000n * ONE };
        pools = pools.map((p) => (p.token === no(0) ? { ...p, positions: [...p.positions.slice(0, 1), more] } : p));
        return playBatches(batches);
      }) as never;
      await run(plan);
      expect(trades).toEqual(alone);
      expect(priceOf(no(0))).toBeLessThan(0.995 + 0.021);
      expect([...allowed.values()]).toContain(0n);
      expect([...allowed.values()].filter((left) => left > 0n)).toEqual([]);
    });

    it("stops a sale with a number near 0 too, when the pool has changed since the quote", async () => {
      const start = [seeded(yes(0), 0.5), seeded(no(0), 0.5)];
      const plan: Plan = {
        numbers: { 0: 0.01 },
        held: { 0: { yes: 5000 } },
        amount: 0,
        meanwhile: () => (pools = [seeded(yes(0), 0.49), pools[1]]), // so more is sold than the pool takes
      };
      pools = start;
      await run(plan);
      const alone = trades;
      expect(alone[0]).toMatchObject({ outcome: yes(0), action: "sell" });
      expect(alone[0].size).toBeGreaterThan(500);

      pools = start;
      outside.send = ((batches: CallBatchesInput) => {
        const more = { from: tickOf(0.0001), to: tickOf(0.0009), liquidity: 5_000n * ONE };
        pools = pools.map((p) => (p.token === yes(0) ? { ...p, positions: [...p.positions.slice(0, 1), more] } : p));
        return playBatches(batches);
      }) as never;
      await run(plan);
      expect(trades[0]).toEqual(alone[0]);
      expect(priceOf(yes(0))).toBeGreaterThan(0.00099);
      expect([...allowed.values()].filter((left) => left > 0n)).toEqual([]);
    });

    it.each(["bought", "sold from balance", "minted and sold"])("keeps the calls of a trade in one transaction: 40 markets %s", async (how) => {
      const all = Array.from({ length: 40 }, (_, n) => n);
      pools = all.flatMap((n) => [seeded(yes(n), how === "minted and sold" ? 0.75 : 0.5), seeded(no(n), 0.47)]);
      await run({
        numbers: Object.fromEntries(all.map((n) => [n, how === "bought" ? 0.7 : how === "minted and sold" ? 0.6 : 0.3])),
        held: how === "sold from balance" ? Object.fromEntries(all.map((n) => [n, { yes: 5 }])) : undefined,
        amount: how === "sold from balance" ? 0 : 400,
      });
      expect(trades.length).toBeGreaterThanOrEqual(40);
      expect(sent.filter((calls) => calls.length > 50).length).toBeGreaterThan(0);
      for (const calls of sent) {
        expect(calls.length).toBeLessThanOrEqual(100);
        const names = calls.map(({ data }) => decodeFunctionData({ abi: callAbi, data }).functionName);
        // As many approvals before each swap or split as it needs, and none left for the next transaction
        expect(names[0]).toBe("approve");
        names.forEach((name, i) => name !== "approve" && expect(names[i - 1]).toBe("approve"));
        const approvals = calls.filter((_, i) => names[i] === "approve").length;
        expect(approvals).toBeGreaterThanOrEqual(names.length - approvals);
        const last = decodeFunctionData({ abi: callAbi, data: calls[calls.length - 1].data });
        if (last.functionName === "approve") expect(last.args[1]).toBe(0n);
      }
      expect([...allowed.values()].filter((left) => left > 0n)).toEqual([]);
    });

    it("holds back a buy in a pool that is already past the number", async () => {
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.5), seeded(yes(1), 0.5), seeded(no(1), 0.5)];
      const ran = await run({
        numbers: { 0: 0.6, 1: 0.6 },
        amount: 100,
        meanwhile: () => (pools = [seeded(yes(0), 0.7), ...pools.slice(1)]),
      });
      expect(heldBack(ran)).toEqual([contest.nameOf(0)]);
      expect(tradesOn(0)).toEqual([]);
    });

    it("sends nothing more once a batch may be on its way, not even to merge the mint back", async () => {
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.5)];
      const error = unconfirmedBatch("0xopen");
      const send = vi.fn(async () => ({ status: false, error, completedBatches: 1 }));
      outside.send = send;
      expect(await run({ numbers: { 0: 0.6 }, amount: 100 })).toMatchObject({ stopped: error.message });
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("still trades when a price moved a little", async () => {
      pools = [seeded(yes(0), 0.5), seeded(no(0), 0.5)];
      const ran = await run({
        numbers: { 0: 0.6 },
        amount: 100,
        meanwhile: () => (pools = [seeded(yes(0), 0.51), seeded(no(0), 0.49)]),
      });
      expect(heldBack(ran)).toEqual([]);
      expect(tradesOn(0).length).toBeGreaterThan(0);
    });
  });
});
