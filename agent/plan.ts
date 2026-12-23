import { createHash } from "node:crypto";
import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { CreateCallAbi } from "@/abis/CreateCallAbi";
import type { Execution } from "@/hooks/useCheck7702Support";
import { mergeFromRouter, redeemFromRouter, splitFromRouter } from "@/lib/on-chain/routerCalls";
import { getUniswapSwapExecution } from "@/lib/trade/executeUniswapTrade";
import {
  getSellAllZcashQuotes,
  getSellFromBalanceZcashQuotes,
  getZcashQuotes,
  type ZcashLegQuoter,
} from "@/lib/trade/planZcashQuotes";
import { numberLimit, OutOfBoundsError } from "@/lib/trade/ownNumber";
import { settleZcashPresale, zcashRows, type ZcashPredictions } from "@/lib/trade/zcashRows";
import type { UniswapQuoteTradeResult, ZcashRow, ZcashTableData } from "@/types";
import { planZcashSetMerges } from "@/utils/completeSets";
import { ARB_SUM_THRESHOLD, MIN_PRICE } from "@/utils/constants";
import { allocateZcashBudget, getZcashMinMint, isZcashRowFundable } from "@/utils/zcashBudget";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import type { ZcashRoundId } from "@/utils/zcashRounds";
import { encodeFunctionData, formatUnits, parseAbi, parseUnits, type Address, type Hex } from "viem";
import {
  ask,
  erc20,
  feesNow,
  isNoPool,
  quoteDetails,
  quoterAt,
  readPools,
  tradeWalletOf,
  unsoldLine,
  type Block,
  type Chain,
  type Holdings,
  type Market,
  type Pools,
} from "./chain";
import { moneyOf } from "./ballot";
import type { AgentContest } from "./contests";
import { clean, Nothing, plural, show, Stop } from "./text";

export type Side = "YES" | "NO" | "UP" | "DOWN";
/** Amounts are whole numbers of the token's smallest unit, as text, so a plan is plain JSON. */
export type Leg =
  | { do: "mint"; amount: string }
  | { do: "merge"; amount: string }
  /**
   * Turns a splitter's tokens back into the one they came from. `amount` is what the sales before it
   * bring at least, `about` what they bring at today's prices. When it is sent it takes what is there.
   */
  | { do: "join"; amount: string; about: string }
  | { do: "swap"; action: "buy" | "sell"; side: Side; amountIn: string; out: string; minOut: string; fee: number; priceBefore: number; priceAfter: number }
  | { do: "redeem"; indexes: number[]; amounts: string[]; pays: string };

export interface PlannedMarket {
  market: Address;
  number: number;
  project: string;
  /** The person's number, where they gave one. */
  probability?: number;
  tokens: Address[];
  legs: Leg[];
}
export interface Tx {
  chainId: number;
  from: Address;
  to: Address;
  value: string;
  data: Hex;
}
export type StepKind = "create" | "deposit" | "markets" | "withdraw" | "return" | "return-eth";
export interface Step {
  kind: StepKind;
  title: string;
  /** For a deposit, a withdrawal, or money that goes back. ETH: at most this, since the fees come off it. */
  amount?: string;
  /** Where money goes back to. `run` takes only the address the wallet's key signed. */
  to?: Address;
  markets?: PlannedMarket[];
  /** The most collateral this step can take, even if every sale pays its minimum. */
  need: string;
  gas: string;
  tx: Tx;
}
export type PlanKind = "trade" | "sell" | "redeem" | "withdraw" | "return";
export interface Plan {
  format: 1;
  kind: PlanKind;
  contest: string;
  chainId: number;
  owner: Address;
  tradeWallet: Address;
  block: string;
  /** The chain's time when it was made, in seconds. */
  time: string;
  /** The person's limit on collateral for this contest, and how much of it was used already. */
  limit?: string;
  used?: string;
  slippageBps: number;
  predictions?: ZcashRow[];
  /** What the trade wallet held: the plan is only good for this. */
  holdings: Record<string, string>;
  money: string;
  steps: Step[];
  expectedFee: string;
  maxFee: string;
  /** Markets left out, and why. */
  leftOut: string[];
  notes: string[];
  /** Selling out of a nested contest: the collateral that comes back, and what stays and why. */
  back?: { least: string; about: string };
  stays?: string[];
  /** Trading: the collateral lost if what the plan does were sold again right after it. Missing: it could not be read. */
  roundTrip?: string;
  /** Sending the ETH home although something stays, as the person chose: the most that can still pay. */
  leaves?: string;
  id: string;
}

export const MAX_SLIPPAGE_BPS = 500;
export const PLAN_LIFETIME_SECONDS = 15 * 60;

/** Gas per part, measured on a copy of Optimism with room added; the real figure is asked before sending. */
export const GAS = { base: 60_000n, create: 1_000_000n, transfer: 90_000n, eth: 40_000n, mint: 620_000n, merge: 420_000n, swap: 230_000n, redeem: 330_000n };
/** A splitter's calls, by its number of tokens: each is moved, and made or taken in. */
const perToken = { mint: 175_000n, join: 165_000n, redeem: 90_000n };
/**
 * The same as measured, without that room: a swap by its own quote and what is around it (approvals,
 * router), and a set of three tokens. A swap that crosses much of its pool takes more than `GAS.swap`.
 */
const REAL_GAS = { aroundSwap: 50_000n, mint: 350_000n };
/** Markets are packed up to this, well under the chain's cap for one transaction. */
const GAS_PER_TX = 11_000_000n;
/** The gas of each planned swap by its own quote. Not in the plan file: `run` asks the node for the step's. */
const swapGas = new WeakMap<Leg, bigint>();

/** A whole run usually costs well under a tenth of this. */
const HIGH_FEE = 10n ** 15n;
const LEAST_FEE_CAP = 10n ** 14n;

const oracleAbi = parseAbi(["function getL1FeeUpperBound(uint256) view returns (uint256)"]);

export const planId = (plan: Omit<Plan, "id">) => createHash("sha256").update(JSON.stringify({ ...plan, id: undefined })).digest("hex");

/** Yes and No stand first and second in their markets, Down and Up in theirs. */
const SIDES: Record<Side, number> = { YES: YES_INDEX, NO: NO_INDEX, DOWN: 0, UP: 1 };
export const tokenIndex = (side: Side) => SIDES[side];
export const sidesOf = (level: Market["level"]): [Side, Side] => (level === "repository" ? ["DOWN", "UP"] : ["YES", "NO"]);
export const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** The most money a market's legs have outstanding at any point, with every sale at its minimum. */
export function needOf({ legs }: PlannedMarket): bigint {
  let money = 0n;
  let lowest = 0n;
  for (const leg of legs) {
    if (leg.do === "mint") money -= BigInt(leg.amount);
    else if (leg.do === "merge" || leg.do === "join") money += BigInt(leg.amount);
    else if (leg.do === "swap") money += leg.action === "buy" ? -BigInt(leg.amountIn) : BigInt(leg.minOut);
    if (money < lowest) lowest = money;
  }
  return -lowest;
}

/** The part of that which is the contest's collateral: what the limit is about. */
export const collateralNeed = (contest: AgentContest, markets: PlannedMarket[]) =>
  sum(markets.filter(({ market }) => moneyOf(contest, market) === contest.collateral.address).map(needOf));

/** Money in minus money out if every quote holds. Negative when the market pays. */
export const costOf = ({ legs }: PlannedMarket) =>
  sum(
    legs.map((leg) => {
      if (leg.do === "mint") return BigInt(leg.amount);
      if (leg.do === "merge") return -BigInt(leg.amount);
      if (leg.do === "join") return -BigInt(leg.about);
      if (leg.do === "redeem") return -BigInt(leg.pays);
      return leg.action === "buy" ? BigInt(leg.amountIn) : -BigInt(leg.out);
    }),
  );

/** What the trade wallet holds, per token, once these are carried out at today's prices. */
export function holdingsAfter(holdings: Holdings, markets: PlannedMarket[], contest: AgentContest): Holdings {
  const held: Holdings = { ...holdings };
  const add = (token: string, amount: bigint) => (held[token.toLowerCase()] = (held[token.toLowerCase()] ?? 0n) + amount);
  for (const market of markets) {
    add(moneyOf(contest, market.market), -costOf(market));
    for (const leg of market.legs) {
      if (leg.do === "mint") market.tokens.forEach((token) => add(token, BigInt(leg.amount)));
      if (leg.do === "merge") market.tokens.forEach((token) => add(token, -BigInt(leg.amount)));
      if (leg.do === "join") market.tokens.forEach((token) => add(token, -BigInt(leg.about)));
      if (leg.do === "redeem") leg.indexes.forEach((i, k) => add(market.tokens[i], -BigInt(leg.amounts[k])));
      if (leg.do === "swap") add(market.tokens[tokenIndex(leg.side)], leg.action === "buy" ? BigInt(leg.out) : -BigInt(leg.amountIn));
    }
  }
  return held;
}

/** Whether a trade leaves a pool's price above 1, more than any of its tokens can pay. */
export const goesAboveOne = (markets: PlannedMarket[]) => markets.some(({ legs }) => legs.some((leg) => leg.do === "swap" && Math.max(leg.priceBefore, leg.priceAfter) > 1));

/** What swaps give up against the price before them, in pool fees and the price they move, and how much they trade. */
export function tradingCost(markets: PlannedMarket[]) {
  let [lost, traded] = [0, 0];
  for (const leg of markets.flatMap(({ legs }) => legs)) {
    if (leg.do !== "swap") continue;
    const [paid, got] = [Number(leg.amountIn) / 1e18, Number(leg.out) / 1e18];
    lost += leg.action === "buy" ? paid - got * leg.priceBefore : paid * leg.priceBefore - got;
    traded += leg.action === "buy" ? paid : paid * leg.priceBefore;
  }
  return { lost, traded };
}

/**
 * What the trades themselves can win or lose, against not making them, in the token each market is paid
 * in: if the person's numbers are right, and with every result at the end that is best or worst for
 * them. A number in a yes/no market is a chance, so there "right" is what it comes to on average.
 */
export function atStake(markets: PlannedMarket[]) {
  const total = { right: 0, best: 0, worst: 0 };
  for (const market of markets) {
    let [first, second] = [0n, 0n]; // Yes or Up, and No or Down
    for (const leg of market.legs) {
      if (leg.do === "mint") [first, second] = [first + BigInt(leg.amount), second + BigInt(leg.amount)];
      if (leg.do !== "swap") continue;
      const change = leg.action === "buy" ? BigInt(leg.out) : -BigInt(leg.amountIn);
      if (leg.side === "UP" || leg.side === "YES") first += change;
      else second += change;
    }
    const [u, d, paid] = [first, second, costOf(market)].map((amount) => Number(amount) / 1e18);
    const at = (result: number) => u * result + d * (1 - result) - paid;
    total.right += at(market.probability!);
    total.best += Math.max(at(0), at(1));
    total.worst += Math.min(at(0), at(1));
  }
  return total;
}

/**
 * The pool price a trade may not go past, from the person's number: the swap itself stops there,
 * whatever happens to the pool before it goes through. Worked out from the number again every time, so
 * a plan file can't say another one. None for someone who is getting out and gave no number.
 */
const priceLimit = (leg: Extract<Leg, { do: "swap" }>, { probability }: PlannedMarket, token: Address, money: Address) =>
  probability === undefined
    ? undefined
    : numberLimit(leg.action, ownValue(leg.side, probability), token.toLowerCase() < money.toLowerCase()).sqrtPriceX96;

/**
 * One market's calls, in order. Every approval is for exactly the amount the next call takes. A swap
 * that stops early leaves part of its approval unused, so that one is taken back.
 */
function marketCalls(chain: Chain, contest: AgentContest, wallet: Address, market: PlannedMarket): Execution[] {
  const { router, uniswapRouter } = chain.info;
  const collateral = contest.collateral.address;
  const money = moneyOf(contest, market.market);
  return market.legs.flatMap((leg): Execution[] => {
    switch (leg.do) {
      case "mint":
        return splitFromRouter(router, BigInt(leg.amount), market.market, money, collateral);
      case "merge":
      case "join":
        return mergeFromRouter(router, BigInt(leg.amount), market.market, market.tokens, collateral);
      case "redeem":
        return redeemFromRouter(
          router,
          collateral,
          market.market,
          leg.indexes.map((i) => market.tokens[i]),
          leg.indexes.map(BigInt),
          leg.amounts.map(BigInt),
        );
      case "swap": {
        const token = market.tokens[tokenIndex(leg.side)];
        const [tokenIn, tokenOut] = leg.action === "buy" ? [money, token] : [token, money];
        return [
          approve(tokenIn, uniswapRouter, BigInt(leg.amountIn)),
          getUniswapSwapExecution(
            {
              tokenIn,
              tokenOut,
              fee: leg.fee,
              recipient: wallet,
              amountIn: BigInt(leg.amountIn),
              amountOutMinimum: BigInt(leg.minOut),
              sqrtPriceLimitX96: priceLimit(leg, market, token, money),
            },
            uniswapRouter,
          ),
          approve(tokenIn, uniswapRouter, 0n),
        ];
      }
    }
  });
}

const approveAbi = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);
const approve = (token: Address, spender: Address, amount: bigint): Execution => ({
  to: token,
  value: 0n,
  data: encodeFunctionData({ abi: approveAbi, functionName: "approve", args: [spender, amount] }),
});

/**
 * A step's transaction, made only from what the step says. `run` makes it again and compares, so the
 * transaction in a plan file can not say something else than the plan does.
 */
export function transactionOf(chain: Chain, contest: AgentContest, owner: Address, step: Omit<Step, "tx" | "gas">): Tx {
  const wallet = tradeWalletOf(chain, owner);
  const tx = (to: Address, data: Hex): Tx => ({ chainId: chain.info.id, from: owner, to, value: "0", data });
  const batch = (calls: { to: Address; data: Hex }[]) =>
    tx(wallet.address, encodeFunctionData({ abi: TradeExecutorAbi, functionName: "batchExecute", args: [calls.map(({ to, data }) => ({ to, data }))] }));
  const pay = (to: Address) => encodeFunctionData({ abi: erc20, functionName: "transfer", args: [to, BigInt(step.amount ?? 0)] });
  switch (step.kind) {
    case "create":
      return tx(chain.info.createCall, encodeFunctionData({ abi: CreateCallAbi, functionName: "performCreate2", args: [0n, wallet.deploymentData, wallet.salt] }));
    case "deposit":
      return tx(contest.collateral.address, pay(wallet.address));
    case "withdraw":
      return batch([{ to: contest.collateral.address, data: pay(owner) }]);
    case "return":
      return tx(contest.collateral.address, pay(step.to!));
    case "return-eth":
      return { ...tx(step.to!, "0x"), value: step.amount! };
    case "markets":
      return batch((step.markets ?? []).flatMap((market) => marketCalls(chain, contest, wallet.address, market)));
  }
}

export interface Situation {
  chain: Chain;
  contest: AgentContest;
  block: Block;
  owner: Address;
  tradeWallet: Address;
  tradeWalletExists: boolean;
  /** The contest's tokens in the trade wallet. */
  holdings: Holdings;
  /** The collateral in the trade wallet, and in the person's own wallet. */
  money: bigint;
  ownMoney: bigint;
  markets: Market[];
  /** How many transactions the person's wallet had sent by then, whoever sent them. */
  sent: number;
}

/** Markets that can go out together, and what their transactions are called. */
export interface Phase {
  markets: PlannedMarket[];
  title: (markets: PlannedMarket[]) => string;
}
type More = Pick<Plan, "slippageBps" | "leftOut" | "notes"> &
  Partial<Pick<Plan, "limit" | "used" | "predictions" | "back" | "stays" | "leaves">> & {
    maxFee?: bigint;
    before?: Omit<Step, "tx">[];
    /** Works out the plan's `roundTrip`. */
    roundTrip?: () => Promise<string | undefined>;
  };

/**
 * No trade needs the figure for selling again, so a plan doesn't wait for it past this, from the start of the
 * command. A plan takes 10 to 20 seconds without it, and a node that had too many requests can refuse all for
 * 30 more. Some of the tools that agents run commands with give up after 60.
 */
const FIGURE_BY_MS = 45_000;
let isLeftOpen = false;
/** Whether reads for a figure that nobody waits for any more are still going on. */
export const leftOpen = () => isLeftOpen;

/** What `work` gives, or undefined if this command has taken too long by then. */
async function inTime<T>(work: () => Promise<T>): Promise<T | undefined> {
  const left = FIGURE_BY_MS - performance.now(); // counted from the start of the command
  if (left <= 0) return undefined;
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      isLeftOpen = true;
      resolve(undefined);
    }, left);
  });
  return Promise.race([work().finally(() => clearTimeout(timer)), late]);
}

/** Groups markets into transactions, phase after phase, and adds the steps that have to come first. */
export async function finish(at: Situation, kind: PlanKind, phases: Phase[], more: More): Promise<Plan> {
  const { chain, contest, owner } = at;
  const gasOfLeg = (leg: Leg, tokens: bigint) =>
    leg.do === "join" || (tokens > 3n && leg.do === "mint")
      ? GAS.base + tokens * perToken[leg.do]
      : leg.do === "redeem" && tokens > 3n
        ? GAS.redeem + BigInt(leg.indexes.length) * perToken.redeem
        : GAS[leg.do as Exclude<Leg["do"], "join">];
  const gasOf = ({ legs, tokens }: PlannedMarket) => {
    const usual = legs.map((leg) => gasOfLeg(leg, BigInt(tokens.length)));
    const real = legs.map((leg, i) => (leg.do === "swap" ? (swapGas.get(leg) ?? 0n) + REAL_GAS.aroundSwap : leg.do === "mint" && tokens.length === 3 ? REAL_GAS.mint : usual[i]));
    return max(sum(usual), sum(real));
  };
  const grouped = phases.flatMap(({ markets: planned, title }) => {
    const groups: PlannedMarket[][] = [];
    let gas = 0n;
    for (const market of planned) {
      if (!groups.length || gas + gasOf(market) > GAS_PER_TX) {
        groups.push([]);
        gas = GAS.base;
      }
      groups[groups.length - 1].push(market);
      gas += gasOf(market);
    }
    return groups.map((markets, i) => ({
      kind: "markets" as const,
      title: `${title(markets)}${groups.length > 1 ? `, part ${i + 1} of ${groups.length}` : ""}`,
      markets,
      need: String(collateralNeed(contest, markets)),
      gas: String(GAS.base + sum(markets.map(gasOf))),
    }));
  });
  const bare: Omit<Step, "tx">[] = [...(more.before ?? []), ...grouped];
  if (!bare.length) throw new Stop("There is nothing to do.");
  const steps: Step[] = bare.map((step) => ({ ...step, tx: transactionOf(chain, contest, owner, step) }));

  const { price: gasPrice } = await feesNow(chain);
  const l1 = await Promise.all(steps.map((step) => l1Fee(chain, step.tx.data)));
  const expectedFee = sum(steps.map((step, i) => BigInt(step.gas) * gasPrice + l1[i]));
  // Three times, but never so little that a rise of a few cents stops a run half-way
  const usual = expectedFee * 3n > LEAST_FEE_CAP ? expectedFee * 3n : LEAST_FEE_CAP;
  if (expectedFee > HIGH_FEE) more.notes.push(`Network fees are unusually high right now: this would pay about ${formatUnits(expectedFee, 18).slice(0, 8)} ETH, and a run normally costs less than 0.0001. Waiting an hour often helps.`);
  const roundTrip = more.roundTrip && (await inTime(more.roundTrip));
  const plan: Omit<Plan, "id"> = {
    format: 1,
    kind,
    contest: contest.id,
    chainId: chain.info.id,
    owner,
    tradeWallet: at.tradeWallet,
    block: String(at.block.number),
    time: String(at.block.timestamp),
    limit: more.limit,
    used: more.used,
    slippageBps: more.slippageBps,
    predictions: more.predictions,
    holdings: Object.fromEntries(Object.entries(at.holdings).filter(([, v]) => v > 0n).map(([k, v]) => [k, String(v)])),
    money: String(at.money),
    steps,
    expectedFee: String(expectedFee),
    maxFee: String(more.maxFee ?? usual),
    leftOut: more.leftOut,
    notes: more.notes,
    back: more.back,
    stays: more.stays,
    roundTrip,
    leaves: more.leaves,
  };
  const tidy = JSON.parse(JSON.stringify(plan)) as Omit<Plan, "id">;
  return { ...tidy, id: planId(tidy) };
}

/** What publishing this much data costs, where the chain charges for it. An upper bound. */
export const l1Fee = async (chain: Chain, data: Hex) => {
  const address = chain.info.l1FeeOracle;
  if (!address) return 0n;
  return ask("the network fee", () =>
    chain.client.readContract({ address, abi: oracleAbi, functionName: "getL1FeeUpperBound", args: [BigInt(data.length / 2 + 120)] }),
  );
};

export const balancesOf = (at: Situation) => at.holdings as { [token: string]: bigint };

/** The website's rows from pools that were read already. */
function rowsFrom(at: Situation, markets: Market[], pools: Pools, predictions: ZcashPredictions) {
  const marketsData = Object.fromEntries(
    markets.map((market) => {
      const yes = pools.site[market.tokens[YES_INDEX]];
      const no = pools.site[market.tokens[NO_INDEX]];
      return [market.project, { id: market.id, yesPrice: yes?.price ?? null, yesPool: yes?.pool ?? null, noPrice: no?.price ?? null, noPool: no?.pool ?? null }];
    }),
  );
  const list = markets.map((market) => ({ id: market.id, wrappedTokens: market.tokens, collateralToken: at.contest.collateral.address }));
  return zcashRows({ marketsData, markets: list } as never, predictions, balancesOf(at), at.contest.round as ZcashRoundId);
}

/** The rows exactly as the website builds them, from prices read on the chain. */
async function rowsOf(at: Situation, predictions: ZcashPredictions) {
  const pools = await readPools(at.chain, at.contest, at.markets, at.block, (market, side, prices) => {
    const targets: number[] = [];
    const given = predictions[market.project.toLowerCase()];
    if (given) {
      const yes = Math.min(Math.max(given.probability, MIN_PRICE), 1 - MIN_PRICE);
      targets.push(side === YES_INDEX ? yes : 1 - yes);
    }
    const total = (prices[YES_INDEX] ?? 0) + (prices[NO_INDEX] ?? 0);
    if (total > 1 + ARB_SUM_THRESHOLD && prices[side]) targets.push(prices[side]! / total);
    return targets;
  });
  return { rows: rowsFrom(at, at.markets, pools, predictions), pools };
}

/** After a first sale from balance the pool has moved: price the next sale of that token from there. */
export function afterSales(quote: ZcashLegQuoter, sold: UniswapQuoteTradeResult[]): ZcashLegQuoter {
  const first = new Map(sold.map((q) => [q.sellToken.toLowerCase(), q]));
  return async (amount, outcome, collateral, action, ownPrice) => {
    const before = action === "sell" ? first.get(outcome.address.toLowerCase()) : undefined;
    if (!before) return quote(amount, outcome, collateral, action, ownPrice);
    const amountIn = parseUnits(amount, 18);
    const both = await quote(formatUnits(amountIn + BigInt(before.sellAmount), 18), outcome, collateral, action, ownPrice);
    const rest = { ...both, value: both.value - before.value, sellAmount: String(amountIn) };
    const { priceAfter, gas } = quoteDetails.get(both)!;
    quoteDetails.set(rest, { priceBefore: quoteDetails.get(before)!.priceAfter, priceAfter, gas });
    return rest;
  };
}

/**
 * Prices sales as they will be once the plan's trades are made, from the pools as they are now. A pool
 * goes back over the same prices: a sale after a purchase first gets back what the purchase paid in,
 * without its fee, for the tokens it gave, and pays the fee once more. What is sold beyond that goes on
 * from today's price.
 */
export function quoterAfter(at: Situation, pools: Pools, markets: PlannedMarket[]): ZcashLegQuoter {
  const { chain, contest, block } = at;
  const today = quoterAt(chain, contest, pools, block);
  const own = quoterAt(chain, contest, pools, block, contest.poolFee);
  // The plan's trades leave these as they are
  const open = Object.fromEntries(Object.entries(pools.open).map(([token, list]) => [token, list.filter(({ fee }) => fee !== contest.poolFee)]));
  const others = quoterAt(chain, contest, { ...pools, open }, block);
  const made = new Map<string, Extract<Leg, { do: "swap" }>[]>();
  for (const { tokens, legs } of markets) {
    for (const leg of legs) if (leg.do === "swap") made.set(tokens[tokenIndex(leg.side)], [...(made.get(tokens[tokenIndex(leg.side)]) ?? []), leg]);
  }
  return async (amount, outcome, money, action) => {
    const before = made.get(outcome.address.toLowerCase());
    if (!before || action !== "sell") return today(amount, outcome, money, action);
    const amountIn = parseUnits(amount, 18);
    const swap = async (way: "buy" | "sell", size: bigint) => (await own(formatUnits(size, 18), outcome, money, way)).value;
    const inOwnPool = async () => {
      const bought = before.find((leg) => leg.action === "buy");
      if (!bought) return (await swap("sell", amountIn + sum(before.map((leg) => BigInt(leg.amountIn))))) - sum(before.map((leg) => BigInt(leg.out)));
      const without = (size: bigint) => (size * BigInt(1_000_000 - bought.fee)) / 1_000_000n;
      const [paid, got] = [without(BigInt(bought.amountIn)), BigInt(bought.out)];
      const beyond = without(amountIn) - got;
      if (beyond >= DUST) return paid + (await swap("sell", (beyond * 1_000_000n) / BigInt(1_000_000 - bought.fee)));
      if (beyond > -DUST) return paid;
      // Not all of them: the first ones, which were the cheapest, are not sold. What did those cost?
      let first = (BigInt(bought.amountIn) * -beyond) / got;
      for (let i = 0; i < 4; i++) first = (first * -beyond) / (await swap("buy", first));
      return paid - without(first);
    };
    const orNone = (error: unknown) => {
      if (isNoPool(error)) return undefined;
      throw error;
    };
    const [here, there] = await Promise.all([inOwnPool().catch(orNone), others(amount, outcome, money, "sell").then(({ value }) => value, orNone)]);
    const value = here !== undefined && (there === undefined || here > there) ? here : there;
    if (value === undefined) return today(amount, outcome, money, action);
    const result: UniswapQuoteTradeResult = { value, decimals: 18, buyToken: money.address, sellToken: outcome.address, sellAmount: String(amountIn), swapType: "sell", fee: contest.poolFee };
    quoteDetails.set(result, { priceBefore: 0, priceAfter: 0, gas: 0n });
    return result;
  };
}

/** What is lost by a plan's trades and by selling again right after them, against selling without them. */
export const lostBy = (paid: bigint, now: bigint | undefined, then: bigint | undefined) =>
  now === undefined || then === undefined ? undefined : String(paid + now > then ? paid + now - then : 0n);

const keepSlippage = (value: bigint, bps: number) => (value * BigInt(10_000 - bps)) / 10_000n;

/** A price may miss the person's number by the pool's fee, and by what rounding a size can do. */
const ROUNDING = 1e-4;

/** What a token is worth by the person's number: Yes pays with that probability, No with the rest. So do Up and Down. */
export const ownValue = (side: Side, probability: number) => (side === "YES" || side === "UP" ? probability : 1 - probability);

/** The least a sale must bring for the person's own number not to be undercut. */
const ownFloor = (amountIn: bigint, side: Side, probability: number, fee: number) =>
  parseUnits((Number(formatUnits(amountIn, 18)) * ownValue(side, probability) * (1 - fee / 1e6 - ROUNDING)).toFixed(18) as `${number}`, 18);

/** The least a purchase must give for the person's own number not to be passed. None will do for what is worth nothing. */
const ownLeast = (amountIn: bigint, side: Side, probability: number, fee: number) => {
  const most = ownValue(side, probability) * (1 + fee / 1e6 + ROUNDING);
  return most > 1e-9 ? parseUnits((Number(formatUnits(amountIn, 18)) / most).toFixed(18) as `${number}`, 18) : 2n ** 256n - 1n;
};

/**
 * Whether every trade is one the person's own number agrees with: nothing sold for less than it is
 * worth by that number, nothing bought for more. However a pool got its price, and whatever the maths
 * made of it, a market where this fails is left alone.
 */
export const fitsNumber = (legs: Leg[], probability: number) =>
  legs.every((leg) => {
    if (leg.do !== "swap") return true;
    return BigInt(leg.minOut) >= ownMinimum(leg, probability);
  });

const ownMinimum = (leg: Extract<Leg, { do: "swap" }>, probability: number) =>
  (leg.action === "sell" ? ownFloor : ownLeast)(BigInt(leg.amountIn), leg.side, probability, leg.fee);

/** Raises the minimum of every trade to the person's number, where the slippage would allow less. */
export function protect(legs: Leg[], probability: number): Leg[] {
  return legs.map((leg) => {
    if (leg.do !== "swap") return leg;
    const floor = ownMinimum(leg, probability);
    if (floor <= BigInt(leg.minOut) || floor > BigInt(leg.out)) return leg;
    const raised = { ...leg, minOut: String(floor) };
    swapGas.set(raised, swapGas.get(leg) ?? 0n);
    return raised;
  });
}

/** Turns quotes into legs. `available` is what the trade wallet holds at that point; each sale takes from it. */
export function swapLegs(quotes: UniswapQuoteTradeResult[], market: Market, available: Partial<Record<Side, bigint>>, bps: number): Leg[] {
  return quotes.map((quote) => {
    const token = (quote.swapType === "buy" ? quote.buyToken : quote.sellToken).toLowerCase();
    const [first, second] = sidesOf(market.level);
    const side: Side = token === market.tokens[0] ? first : second;
    if (token !== market.tokens[tokenIndex(side)]) throw new Stop(`A quote for ${clean(market.project)} is for another market's token. Nothing was planned.`);
    const amountIn = BigInt(quote.sellAmount);
    if (quote.swapType === "sell") {
      const there = available[side] ?? 0n;
      if (amountIn > there) throw new Stop(`The plan would sell more ${side} of ${clean(market.project)} than there is. Nothing was planned.`);
      available[side] = there - amountIn;
    }
    const { priceBefore, priceAfter, gas } = quoteDetails.get(quote)!;
    const leg: Leg = {
      do: "swap",
      action: quote.swapType,
      side,
      amountIn: String(amountIn),
      out: String(quote.value),
      minOut: String(keepSlippage(quote.value, bps)),
      fee: quote.fee,
      priceBefore,
      priceAfter,
    };
    swapGas.set(leg, gas);
    return leg;
  });
}

export const mint = (text: string | undefined) => parseUnits((text ?? "0") as `${number}`, 18);

/** The website's run for `amount`, as legs per market. */
async function tradesFor(at: Situation, rows: ZcashTableData[], quote: ZcashLegQuoter, amount: bigint, bps: number) {
  const presale = await getSellFromBalanceZcashQuotes({ quote, tableData: rows });
  const { settledTableData, proceedsByMarket } = settleZcashPresale(rows, presale.quotes, presale.failed);
  const { results, failed } = await getZcashQuotes({
    quote: afterSales(quote, presale.quotes),
    tableData: allocateZcashBudget({ tableData: settledTableData, amount: formatUnits(amount, 18), proceedsByMarket }),
  });
  // A market one of whose quotes failed is left out whole: never one side of two
  const missing = [...presale.failed, ...failed];
  const isUnfair = ({ error }: { error: unknown }) => error instanceof OutOfBoundsError;
  const unfair = new Set(missing.filter(isUnfair).map(({ row }) => row.marketId));
  const unpriced = new Set(missing.map(({ row }) => row.marketId).filter((id) => !unfair.has(id)));
  const planned = at.markets.flatMap((market): PlannedMarket[] => {
    const row = rows.find((r) => r.marketId === market.id);
    if (!row || unpriced.has(row.marketId) || unfair.has(row.marketId)) return [];
    const result = results.find((r) => r.row.marketId === row.marketId);
    const sold = presale.quotes.filter((q) => market.tokens.includes(q.sellToken.toLowerCase() as Address));
    const available = { YES: at.holdings[market.tokens[YES_INDEX]] ?? 0n, NO: at.holdings[market.tokens[NO_INDEX]] ?? 0n };
    const legs = swapLegs(sold, market, available, bps);
    const sets = mint(result?.mintAmount);
    if (sets > 0n) {
      legs.push({ do: "mint", amount: String(sets) });
      available.YES += sets;
      available.NO += sets;
    }
    if (result) legs.push(...swapLegs(result.quotes, market, available, bps));
    if (!legs.length) return [];
    const probability = row.predictedProbability!;
    const safe = protect(legs, probability);
    if (!fitsNumber(safe, probability)) {
      unfair.add(market.id);
      return [];
    }
    return [{ market: market.id, number: market.number, project: market.project, probability, tokens: market.tokens, legs: safe }];
  });
  const named = (ids: Set<string>) => at.markets.filter((market) => ids.has(market.id));
  return { planned, unpriced: named(unpriced), unfair: named(unfair) };
}

/** What has to happen before a trade that takes `need`: never more than that, and what is there comes first. */
export function moneySteps(at: Situation, need: bigint): Omit<Step, "tx">[] {
  const deposit = need > at.money ? need - at.money : 0n;
  const before: Omit<Step, "tx">[] = [];
  if (!at.tradeWalletExists) before.push({ kind: "create", title: "Create your Deep trade wallet (once)", need: "0", gas: String(GAS.create) });
  if (deposit > 0n) before.push({ kind: "deposit", title: `Move ${show(deposit, 6)} ${at.contest.collateral.symbol} into your trade wallet`, amount: String(deposit), need: "0", gas: String(GAS.transfer) });
  return before;
}

const phase = (verb: string, markets: PlannedMarket[]): Phase => ({ markets, title: ({ length }) => `${verb} ${plural(length, "market")}` });

/** `limit` is the person's limit for the contest, `used` the part of it already in. */
export async function planTrade(
  at: Situation,
  given: { predictions: ZcashRow[]; limit: bigint; used: bigint; slippageBps: number; maxFee?: bigint },
): Promise<Plan> {
  const { symbol } = at.contest.collateral;
  const room = given.limit > given.used ? given.limit - given.used : 0n;
  const predictions = Object.fromEntries(given.predictions.map((row) => [row.project.toLowerCase(), row]));
  const { rows: all, pools } = await rowsOf(at, predictions);
  // No number, no trade. And only trades that the numbers ask for: the website also makes whole sets and
  // sells both sides where they cost more than 1 together. That gains a little, but may sell one side
  // below the person's number, and here no swap does.
  const rows = all.filter((row) => row.hasPrediction).map((row) => ({ ...row, volumeUntilYesEqual: 0, volumeUntilNoEqual: 0 }));
  const quote = quoterAt(at.chain, at.contest, pools, at.block, at.contest.poolFee);

  // If every sale pays only its minimum, a run costs a little more than planned. That must fit the
  // limit as well, so the amount is brought down until it does.
  let amount = room;
  let trades = await tradesFor(at, rows, quote, amount, given.slippageBps);
  let need = sum(trades.planned.map(needOf));
  for (let i = 0; need > room && i < 6; i++) {
    amount = (amount * room * 99_999n) / (need * 100_000n);
    trades = await tradesFor(at, rows, quote, amount, given.slippageBps);
    need = sum(trades.planned.map(needOf));
  }
  if (need > room) throw new Stop("The trades could not be made to fit the limit. Nothing was planned.");

  const fundable = rows.filter(isZcashRowFundable);
  const least = getZcashMinMint(rows);
  const unfair = trades.unfair.map((market) => `${market.project}: its pool would trade at a worse price than your number`);
  if (!trades.planned.length) {
    if (unfair.length) throw new Stop(`Nothing to trade at a price your numbers agree with.\n  - ${unfair.map((line) => clean(line, 240)).join("\n  - ")}`);
    if (trades.unpriced.length) throw new Stop(`${plural(trades.unpriced.length, "market")} could not be priced, and nothing else had a trade to make. Try again in a minute.`);
    if (!fundable.length) throw new Nothing("Your numbers already match the market to within half a point, so there is nothing to trade.");
    if (room === 0n) throw new Stop(`The limit of ${show(given.limit)} ${symbol} for this contest is used up (${show(given.used)} ${symbol} is in), and nothing you hold needs selling. A higher --limit raises the total.`);
    throw new Stop(`${show(room)} ${symbol} is too little: it is split over ${plural(fundable.length, "market")}, and each share has to be big enough to trade. About ${least ?? "?"} ${symbol} reaches them all.`);
  }
  const notes: string[] = [];
  const traded = new Set(trades.planned.map((m) => m.market as string));
  const tooSmall = fundable.filter((row) => !traded.has(row.marketId) && ![...trades.unpriced, ...trades.unfair].some((m) => m.id === row.marketId));
  if (tooSmall.length) notes.push(`${plural(tooSmall.length, "market")} get no trade because their share of the money is too small. About ${least ?? "?"} ${symbol} reaches them all.`);
  if (at.money > given.limit) notes.push(`The trade wallet already holds ${show(at.money)} ${symbol}, more than the limit. This plan still stays within the limit.`);

  /** What selling everything brings in, or undefined if a price could not be read. */
  const brings = async (state: Situation, quoter: ZcashLegQuoter) => {
    const chosen = at.markets.filter((market) => market.tokens.some((token) => (state.holdings[token] ?? 0n) > 0n));
    const sale = await saleOf(state, chosen, rowsFrom(state, chosen, pools, {}), quoter, given.slippageBps);
    return sale.failed.every(({ error }) => isNoPool(error)) ? -sum(sale.planned.map(costOf)) : undefined;
  };
  const roundTrip = async () => {
    const [now, then] = await Promise.all([
      brings(at, quoterAt(at.chain, at.contest, pools, at.block)),
      brings({ ...at, holdings: holdingsAfter(at.holdings, trades.planned, at.contest) }, quoterAfter(at, pools, trades.planned)),
    ]);
    return lostBy(sum(trades.planned.map(costOf)), now, then);
  };
  return finish(at, "trade", [phase("Trade", trades.planned)], {
    roundTrip,
    before: moneySteps(at, need),
    limit: String(given.limit),
    used: String(given.used),
    slippageBps: given.slippageBps,
    maxFee: given.maxFee,
    predictions: given.predictions,
    leftOut: [...trades.unpriced.map((market) => `${market.project}: its price could not be read after several tries`), ...unfair],
    notes,
  });
}

/** Less than this of a token is not worth a transaction. */
export const DUST = 10n ** 14n;

/** Everything held in `chosen`, as legs: matched sets turned back, and the rest sold. `rows` are theirs, in the same order. */
async function saleOf(at: Situation, chosen: Market[], rows: ZcashTableData[], quote: ZcashLegQuoter, bps: number) {
  const { merges, rows: left } = planZcashSetMerges(rows, chosen.flatMap((market) => market.tokens.map((token) => at.holdings[token] ?? 0n)));
  const worthwhile = left.map((row) => ({
    ...row,
    yesBalance: (row.yesBalance ?? 0n) >= DUST ? row.yesBalance : 0n,
    noBalance: (row.noBalance ?? 0n) >= DUST ? row.noBalance : 0n,
  }));
  const { quotes, failed } = await getSellAllZcashQuotes({ quote, tableData: worthwhile });
  const planned = chosen.flatMap((market, i): PlannedMarket[] => {
    const merge = merges.find((m) => m.marketId === market.id);
    const legs: Leg[] = merge ? [{ do: "merge", amount: String(merge.amount) }] : [];
    const available = { YES: left[i].yesBalance ?? 0n, NO: left[i].noBalance ?? 0n };
    legs.push(...swapLegs(quotes.filter((q) => market.tokens.includes(q.sellToken.toLowerCase() as Address)), market, available, bps));
    return legs.length ? [{ market: market.id, number: market.number, project: market.project, tokens: market.tokens, legs }] : [];
  });
  return { merges, planned, failed };
}

/** Merges matched Yes + No + Invalid sets back to collateral, then sells what is left. */
export async function planSell(at: Situation, given: { only?: Market[]; slippageBps: number; maxFee?: bigint }): Promise<Plan> {
  const held = (given.only ?? at.markets).filter((market) => market.tokens.some((token) => (at.holdings[token] ?? 0n) > 0n));
  if (!held.length) throw new Nothing("The trade wallet holds no tokens there, so there is nothing to sell.");
  const chosen = held.filter((market) => !market.resolved);
  // Tokens of the wrong answer stay in the wallet for good: they are no reason to redeem
  const paying = held.filter((market) => market.resolved && market.tokens.some((token, i) => (at.holdings[token] ?? 0n) > 0n && market.payouts[i] > 0n));
  const resolved = paying.length ? `Already resolved: ${plural(paying.length, "market")} where you hold tokens that pay. Use redeem for that: it gives the full value.` : undefined;
  if (!chosen.length) throw new Nothing(resolved ?? "Those markets are resolved, and what is left there pays nothing. There is nothing to sell.");
  const { rows, pools } = await rowsOf({ ...at, markets: chosen }, {});
  const { merges, planned, failed } = await saleOf(at, chosen, rows, quoterAt(at.chain, at.contest, pools, at.block), given.slippageBps);
  const leftOut = [...new Set(failed.map(({ row, error }) => unsoldLine(row.project, error)))];
  if (!planned.length) {
    if (leftOut.length) throw new Stop(`Nothing can be sold now.\n  - ${leftOut.map((l) => clean(l)).join("\n  - ")}`);
    throw new Nothing(
      chosen.some((market) => [YES_INDEX, NO_INDEX].some((side) => (at.holdings[market.tokens[side]] ?? 0n) > 0n))
        ? "What the trade wallet holds there is too little to sell."
        : "Only Invalid tokens are left there, so there is nothing to sell: nobody buys them. They pay only if their question is voided.",
    );
  }
  const invalid = sum(chosen.map((market) => (at.holdings[market.tokens[2]] ?? 0n) - (merges.find((m) => m.marketId === market.id)?.amount ?? 0n)));
  const notes = resolved ? [resolved] : [];
  if (invalid >= DUST) notes.push(`${show(invalid, 2)} Invalid tokens stay in the trade wallet: nobody buys them. They pay only if their question is voided.`);
  return finish(at, "sell", [phase("Sell in", planned)], { slippageBps: given.slippageBps, maxFee: given.maxFee, leftOut, notes });
}

/** Turns the tokens of resolved markets into what they pay. Tokens that pay nothing are left alone. */
export async function planRedeem(at: Situation, given: { maxFee?: bigint }): Promise<Plan> {
  const resolved = at.markets.filter((market) => market.resolved);
  const held = (market: Market) => market.tokens.map((token) => at.holdings[token] ?? 0n);
  const planned = resolved.flatMap((market): PlannedMarket[] => {
    const total = sum(market.payouts);
    const amounts = held(market);
    const indexes = [0, 1, 2].filter((i) => amounts[i] > 0n && market.payouts[i] > 0n);
    if (!indexes.length || total === 0n) return [];
    const pays = sum(indexes.map((i) => (amounts[i] * market.payouts[i]) / total));
    return [{ market: market.id, number: market.number, project: market.project, tokens: market.tokens, legs: [{ do: "redeem", indexes, amounts: indexes.map((i) => String(amounts[i])), pays: String(pays) }] }];
  });
  const waiting = at.markets.filter((market) => !market.resolved && held(market).some((v) => v > 0n)).length;
  if (!planned.length) {
    throw new Nothing(waiting ? `None of the ${plural(waiting, "market")} you hold tokens in is resolved yet, so there is nothing to redeem.` : "The trade wallet holds no token that pays anything.");
  }
  return finish(at, "redeem", [phase("Redeem", planned)], {
    slippageBps: 0,
    maxFee: given.maxFee,
    leftOut: [],
    notes: waiting ? [`${plural(waiting, "market")} you hold tokens in are not resolved yet. Redeem again later for those.`] : [],
  });
}

/** From the trade wallet to the wallet that controls it, never anywhere else. */
export async function planWithdraw(at: Situation, given: { amount?: bigint; maxFee?: bigint }): Promise<Plan> {
  const { symbol } = at.contest.collateral;
  const amount = given.amount ?? at.money;
  if (at.money === 0n) throw new Nothing(`The trade wallet holds no ${symbol}, so there is nothing to withdraw.`);
  if (amount === 0n || amount > at.money) throw new Stop(`The trade wallet holds ${show(at.money)} ${symbol}; ${show(amount)} cannot be withdrawn.`);
  return finish(at, "withdraw", [], {
    before: [{ kind: "withdraw", title: `Move ${show(amount, 6)} ${symbol} from the trade wallet to the wallet that controls it`, amount: String(amount), need: "0", gas: String(GAS.transfer) }],
    slippageBps: 0,
    maxFee: given.maxFee,
    leftOut: [],
    notes: [],
  });
}

/** Every swap of a plan priced again now, in the order it runs in. Returns what got worse than allowed. */
export async function whatGotWorse(at: Situation, markets: PlannedMarket[]): Promise<string[]> {
  const chosen = at.markets.filter((market) => markets.some((m) => m.market === market.id && m.legs.some((leg) => leg.do === "swap")));
  if (!chosen.length) return [];
  const pools = await readPools(at.chain, at.contest, chosen, at.block);
  const worse = await ask("the current prices", () =>
    Promise.all(
      markets.map(async (market) => {
        const sold: UniswapQuoteTradeResult[] = [];
        for (const leg of market.legs) {
          if (leg.do !== "swap") continue;
          const token = { address: market.tokens[tokenIndex(leg.side)], symbol: leg.side, decimals: 18 };
          const money = { ...at.contest.collateral, address: moneyOf(at.contest, market.market) };
          // The very pool the trade goes to, not the best one there is
          const quote = quoterAt(at.chain, at.contest, pools, at.block, leg.fee);
          const now = await afterSales(quote, sold)(formatUnits(BigInt(leg.amountIn), 18), token, money, leg.action, market.probability === undefined ? undefined : ownValue(leg.side, market.probability)).catch((error: Error) => {
            if (error instanceof OutOfBoundsError || isNoPool(error)) return undefined;
            throw error;
          });
          // Far better is out of date as well: the minimum would no longer protect much
          if (now && now.value * 100n > BigInt(leg.minOut) * 112n) return `${market.project}: the price moved a lot in your favour since the plan`;
          if (!now || now.value < BigInt(leg.minOut)) return `${market.project}: ${leg.action} ${leg.side} would now give ${now ? show(now.value) : "nothing"}, the plan allows no less than ${show(BigInt(leg.minOut))}`;
          if (leg.action === "sell") sold.push(now);
        }
        return undefined;
      }),
    ),
  );
  return worse.filter((line) => line !== undefined);
}
