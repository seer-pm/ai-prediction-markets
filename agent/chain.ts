import { MarketViewAbi } from "@/abis/MarketViewAbi";
import { QuoterV2Abi } from "@/abis/QuoterV2Abi";
import { OldTradeExecutorBytecode, TradeExecutorBytecode } from "@/abis/TradeExecutorAbi";
import { generateSalt, predictFactoryAddress } from "@/lib/on-chain/tradeWalletAddress";
import type { ZcashLegQuoter } from "@/lib/trade/planZcashQuotes";
import type { PoolInfo, UniswapQuoteTradeResult } from "@/types";
import { numberLimit, OutOfBoundsError } from "@/lib/trade/ownNumber";
import { formatBytecode, isTwoStringsEqual, tickToTokenPrices } from "@/utils/common";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import { TickMath } from "@uniswap/v3-sdk";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  encodeAbiParameters,
  http,
  type HttpTransportConfig,
  HttpRequestError,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type Transport,
} from "viem";
import { BALLOTS, levelsOf, moneyOf, type Splitter } from "./ballot";
import { CHAINS, viemChain, type AgentChain } from "./chains";
import type { AgentContest } from "./contests";
import { clean, hide, plural, Stop } from "./text";

export const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const factoryAbi = parseAbi(["function getPool(address, address, uint24) view returns (address)"]);
const poolAbi = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
  "function tickBitmap(int16) view returns (uint256)",
  "function ticks(int24) view returns (uint128 gross, int128 net, uint256, uint256, int56, uint160, uint32, bool)",
]);

const splitterAbi = parseAbi([
  "function parentMarket() view returns (address)",
  "function parentOutcome() view returns (uint256)",
  "function numOutcomes() view returns (uint256)",
  "function wrappedOutcome(uint256) view returns (address, bytes)",
  "function outcomes(uint256) view returns (string)",
  "function marketName() view returns (string)",
  "function conditionId() view returns (bytes32)",
  "function questionsIds() view returns (bytes32[])",
]);
const payoutAbi = parseAbi([
  "function payoutDenominator(bytes32) view returns (uint256)",
  "function payoutNumerators(bytes32, uint256) view returns (uint256)",
]);
const questionAbi = parseAbi([
  "function getFinalizeTS(bytes32) view returns (uint32)",
  "function isPendingArbitration(bytes32) view returns (bool)",
  "function getOpeningTS(bytes32) view returns (uint32)",
]);

/** Uniswap v3 fee tiers with the tick spacing each one has. */
const FEE_TIERS = [
  { fee: 100, spacing: 1 },
  { fee: 500, spacing: 10 },
  { fee: 3000, spacing: 60 },
  { fee: 10000, spacing: 200 },
];

export interface Chain {
  info: AgentChain;
  client: PublicClient;
  /** The same node, asked for fewer things at once: a quote takes far more gas than any other read. */
  quoter: PublicClient;
  rpc: string;
  /** The time in the node's last HTTP answer, in seconds. Undefined: it gave none. */
  servedAt: () => number | undefined;
  /** Whether the node answered something since that moment (in milliseconds). If nothing did, it is asked one small thing. */
  answers: (since: number) => Promise<boolean>;
  /** Set once a command that only reads has given the node up. Nothing is asked after that. */
  lost: () => Stop | undefined;
}

/** Requests under way at the same moment. */
const AT_ONCE = 12;
/** The longest wait after one refusal, whatever the node asks for. */
const LONGEST_PAUSE_S = 5;
/** A request that has been refused for this long is not tried for another round. */
const PATIENT_MS = 35_000;
type Patience = { timeout: number; retryCount: number; refusedFor?: number; lostAfter?: number };
/**
 * For commands that only read. Without one good answer for `lostAfter`, the command ends, whatever is still
 * asked: each read has its own tries, so a node that fails in the middle would keep a plan for minutes. It is
 * longer than the public node refuses requests (10 to 30 seconds). Never for `run`: a run in the middle of its
 * transactions has good reasons to wait longer.
 */
export const READING: Patience = { timeout: 20_000, retryCount: 6, lostAfter: 40_000 };

let isLeftOpen = false;
/** Whether requests that nobody waits for any more are still going on. */
export const leftOpen = () => isLeftOpen;
export const leaveOpen = () => void (isLeftOpen = true);

const isTooMany = (error: unknown) => error instanceof BaseError && !!error.walk((e) => e instanceof HttpRequestError && e.status === 429);

/** Lets `max` pieces of work go on at once. The others wait for their turn. */
export function inTurn(max: number) {
  let free = max;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

/**
 * Connects, and refuses a node that is on another chain than the contest. The public node takes about 250
 * requests in 30 seconds, and then refuses all for 10 to 30 seconds. So reads go out many in one request,
 * and a request that is refused keeps its turn until that is over. A node that goes on refusing must not
 * keep a command longer than the tool of an AI agent waits: only the first request to give up waits so long.
 */
export async function connect(chainId: number, rpcUrl: string | undefined, patience: Patience = { timeout: 20_000, retryCount: 6 }): Promise<Chain> {
  const info = CHAINS[chainId];
  if (!info) throw new Stop(`This script does not know chain ${chainId} yet, so it cannot trade there.`);
  const rpc = rpcUrl || info.rpc;
  if (rpcUrl) {
    hide(rpcUrl);
    // An error can quote the part that holds the key without the rest
    for (const part of rpcUrl.split(/[/?&=#:@]+/)) if (part.length >= 16) hide(part);
  }
  let served: number | undefined;
  let refusals = 0; // in a row
  let gaveUp = false;
  let lost: Stop | undefined;
  let goodAt = Date.now();
  let [underWay, isGood, badSince] = [0, true, 0];
  /** `work`, or the end of the command once the node gave nothing for `lostAfter`. */
  const whileInReach = async <T>(work: () => Promise<T>): Promise<T> => {
    const { lostAfter } = patience;
    if (lost) throw lost;
    if (!lostAfter) return work();
    // Time without a request does not count against the node
    if (!underWay++ && isGood) badSince = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const end = new Promise<never>((_, reject) => {
      const look = () => {
        const left = badSince + lostAfter - Date.now();
        if (left > 0) return void (timer = setTimeout(look, left));
        lost ??= new Stop(
          `${refusals ? "The node had too many requests, and takes no more for now" : `The node has not answered for ${Math.round(lostAfter / 1000)} seconds`}. Nothing was sent. Wait a minute and run the same command again, or use another node: --rpc-env <NAME>.`,
        );
        leaveOpen();
        reject(lost);
      };
      look();
    });
    try {
      return await Promise.race([work(), end]);
    } catch (error) {
      isGood = false;
      throw error;
    } finally {
      clearTimeout(timer!);
      underWay--;
    }
  };
  const turn = inTurn(AT_ONCE);
  const transport: Transport = (given) => {
    // Nothing the node answers may send this script to another address: no redirects, and no "ask
    // there instead" (EIP-3668), which viem follows unless told not to
    const options: HttpTransportConfig = {
      timeout: patience.timeout,
      retryCount: patience.retryCount,
      retryDelay: 400,
      fetchOptions: { redirect: "error" },
      // Left to itself, a refused request would wait twice as long each time, and sleep on when it could go out
      fetchFn: async (url, init) => {
        const answer = await fetch(url, init);
        if (answer.ok) {
          refusals = 0;
          isGood = true;
          goodAt = badSince = Date.now();
        }
        if (answer.status !== 429) return answer;
        refusals++;
        const wanted = Number.parseInt(answer.headers.get("retry-after") ?? "", 10);
        const headers = new Headers(answer.headers);
        headers.set("retry-after", String(Math.min(wanted > 0 ? wanted : Math.ceil(refusals / 2), LONGEST_PAUSE_S)));
        return new Response(await answer.text(), { status: answer.status, headers });
      },
      onFetchResponse: ({ headers }) => {
        const time = Date.parse(headers.get("date") ?? "") / 1000;
        served = time > 0 ? time : undefined;
      },
    };
    const node = http(rpc, options)(given);
    const shorter = http(rpc, { ...options, retryCount: Math.ceil(patience.retryCount / 2) })(given);
    // One round of tries can be over before the node takes requests again
    const patient = async (asked: Parameters<typeof node.request>[0]) => {
      const since = Date.now();
      for (let round = 0; ; round++) {
        try {
          return await (round ? shorter : node).request(asked);
        } catch (error) {
          if (!isTooMany(error)) throw error;
          if (gaveUp || round === 2 || Date.now() - since > (patience.refusedFor ?? PATIENT_MS)) {
            gaveUp = true;
            refusals = 3; // what is asked next starts with short waits again
            throw error;
          }
        }
      }
    };
    return { ...node, request: ((asked) => turn(() => whileInReach(() => patient(asked)))) as typeof node.request };
  };
  const open = (batchSize: number) =>
    createPublicClient({ chain: viemChain(info), transport, ccipRead: false, batch: { multicall: { batchSize, wait: 10 } } }) as PublicClient;
  const client = open(16_384);
  const quoter = open(4_096);
  const actual = await ask(`connect to ${info.name}`, () => client.getChainId());
  if (actual !== chainId) {
    throw new Stop(`Wrong chain: the contest is on ${info.name} (${chainId}), but the RPC address answers for chain ${actual}.`);
  }
  let asking: Promise<boolean> | undefined;
  const answers = async (since: number) =>
    goodAt > since || (asking ??= client.getChainId().then(() => true, () => false).finally(() => (asking = undefined)));
  return { info, client, quoter, rpc, servedAt: () => served, answers, lost: () => lost };
}

/** One address often has several nodes behind it, and one of them may not have the block another just named. */
export const isBehind = (error: unknown) =>
  error instanceof BaseError &&
  /(block|header|state)[^.]{0,80}not (found|available|exist)|unknown block|missing trie node|after last accepted block|future block|no state available/i.test(`${error.details ?? ""} ${error.message}`);
const BEHIND_PAUSES_MS = [1_000, 2_000, 3_000, 4_000];

/** A read that failed every retry, said without the node's address or a page of detail. */
export async function ask<T>(what: string, read: () => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await read();
  } catch (error) {
    // The library wraps what a request throws
    for (let cause = error; cause instanceof Error; cause = cause.cause) if (cause instanceof Stop) throw cause;
    if (isTooMany(error)) throw new Stop(`The node did not give a usable answer (${what}): it had too many requests, and takes no more for now. Wait a minute and run the same command again.`);
    if (isBehind(error)) {
      if (attempt < BEHIND_PAUSES_MS.length) {
        await new Promise((resolve) => setTimeout(resolve, BEHIND_PAUSES_MS[attempt]));
        return ask(what, read, attempt + 1);
      }
      throw new Stop("The node is a little behind: it does not have the newest block yet. That passes by itself. Wait a minute and run the same command again.");
    }
    const text = error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : String(error);
    throw new Stop(`The node did not give a usable answer (${what}): ${clean(text, 200)}`);
  }
}

export interface Block {
  number: bigint;
  timestamp: bigint;
}
export const latestBlock = (chain: Chain): Promise<Block> =>
  ask("latest block", () => chain.client.getBlock({ blockTag: "latest" }));

/** Whether this is what became of that very transaction. A node can mix up its answers, or leave a part out: the end, or the fee. */
export const isReceiptOf = (receipt: Partial<TransactionReceipt>, hash: Hex) =>
  receipt.transactionHash?.toLowerCase() === hash.toLowerCase() &&
  (receipt.status === "success" || receipt.status === "reverted") &&
  typeof receipt.gasUsed === "bigint" &&
  typeof receipt.effectiveGasPrice === "bigint";

/** What a transaction pays per unit of gas now: the plan's estimate and the run both go by this. */
export const feesNow = (chain: Chain) =>
  ask("the network fee", async () => {
    const [{ baseFeePerGas }, tip] = await Promise.all([chain.client.getBlock({ blockTag: "latest" }), chain.client.estimateMaxPriorityFeePerGas()]);
    const base = baseFeePerGas ?? 0n;
    return { base, tip, price: base + tip };
  });

export interface Market {
  id: Address;
  /** The proposal's title on the ballot, checked against the market's own name on the chain. */
  project: string;
  number: number;
  name: string;
  outcomes: string[];
  tokens: Address[];
  resolved: boolean;
  payouts: bigint[];
  /** An answer was posted or is being arbitrated: the result is (nearly) public. */
  answered: boolean;
  opensForAnswers: bigint;
  /**
   * In a nested contest only: a repository's own Up/Down market, or a level that nobody trades and
   * that only turns one token into a set of others and back.
   */
  level?: "repository" | "bundle" | "top";
}
/** The markets people have a view on and trade in, without the levels that only split. */
export const tradable = (markets: Market[]) => markets.filter(({ level }) => level === undefined || level === "repository");

/** The contest's markets as the chain has them; stops if one is not what the contest list says. */
export async function readMarkets(chain: Chain, contest: AgentContest, block: Block): Promise<Market[]> {
  if (contest.shape === "nested-up-down") return readNested(chain, contest, block);
  if (contest.shape !== "yes-no") throw new Stop(`${contest.title}: this script does not know "${contest.shape}" markets yet.`);
  const ballot = BALLOTS[contest.round].entries;
  const read = await viewsOf(chain, ballot.map(({ address }) => address), block);
  return read.map((market, i) => {
    const { title, address, number: id } = ballot[i];
    const wrong = (what: string) => new Stop(`Market ${address} (${clean(title)}) is not what the contest list says: ${what}. Nothing was sent.`);
    if (!isTwoStringsEqual(market.id, address)) throw wrong("another address");
    if (!market.marketName.includes(title)) throw wrong(`it is named "${clean(market.marketName)}"`);
    if (!isTwoStringsEqual(market.collateralToken, contest.collateral.address)) throw wrong("it is paid in another token");
    if (BigInt(market.parentMarket.id) !== 0n) throw wrong("it belongs to another market");
    if (market.outcomes.join() !== "Yes,No,Invalid result" || market.wrappedTokens.length !== 3) throw wrong("it is not a Yes/No market");
    return {
      id: address,
      project: title,
      number: id,
      name: market.marketName,
      outcomes: [...market.outcomes],
      tokens: market.wrappedTokens.map((token) => token.toLowerCase() as Address),
      resolved: market.payoutReported,
      payouts: [...market.payoutNumerators],
      answered: market.questions.some((q) => q.finalize_ts > 0 || q.is_pending_arbitration),
      opensForAnswers: BigInt(market.questions[0]?.opening_ts ?? 0),
    };
  });
}

const viewsOf = (chain: Chain, markets: readonly Address[], block: Block) =>
  ask("the contest's markets", () =>
    chain.client.multicall({
      allowFailure: false,
      blockNumber: block.number,
      batchSize: 0,
      contracts: markets.map((address) => ({
        address: chain.info.marketView,
        abi: MarketViewAbi,
        functionName: "getMarket" as const,
        args: [chain.info.marketFactory, address] as const,
      })),
    }),
  );

/** All levels of a nested contest: the repositories in their order, then the bundles, then the top. */
async function readNested(chain: Chain, contest: AgentContest, block: Block): Promise<Market[]> {
  const { top, bundles } = levelsOf(contest)!;
  const ballot = BALLOTS[contest.round].entries;
  const half = Math.ceil(ballot.length / 2);
  const [first, second, ...splitters] = await Promise.all([
    viewsOf(chain, ballot.slice(0, half).map(({ address }) => address), block),
    viewsOf(chain, ballot.slice(half).map(({ address }) => address), block),
    ...[...bundles, top].map((splitter) => readSplitter(chain, contest, splitter, block)),
  ]);
  const home = new Map(bundles.flatMap((bundle) => bundle.tokens.map((token, slot) => [token, { bundle, slot }] as const)));
  const repositories = [...first, ...second].map((market, i): Market => {
    const { title, address, number } = ballot[i];
    const wrong = (what: string) => new Stop(`Market ${address} (${clean(title)}) is not what the contest list says: ${what}. Nothing was sent.`);
    const money = moneyOf(contest, address);
    const { bundle, slot } = home.get(money)!;
    if (!isTwoStringsEqual(market.id, address)) throw wrong("another address");
    if (!market.marketName.includes(` of ${title} in Round 3 `)) throw wrong(`it is named "${clean(market.marketName)}"`);
    if (!isTwoStringsEqual(market.collateralToken, money)) throw wrong("it is paid in another token");
    if (!isTwoStringsEqual(market.parentMarket.id, bundle.id) || market.parentOutcome !== BigInt(slot)) throw wrong("it belongs to another market");
    if (market.outcomes.join() !== "DOWN,UP,Invalid result" || market.wrappedTokens.length !== 3) throw wrong("it is not an Up/Down market");
    return {
      id: address,
      project: title,
      number,
      name: market.marketName,
      outcomes: [...market.outcomes],
      tokens: market.wrappedTokens.map((token) => token.toLowerCase() as Address),
      resolved: market.payoutReported,
      payouts: [...market.payoutNumerators],
      answered: market.questions.some((q) => q.finalize_ts > 0 || q.is_pending_arbitration),
      opensForAnswers: BigInt(market.questions[0]?.opening_ts ?? 0),
      level: "repository",
    };
  });
  return [...repositories, ...splitters];
}

/** A level that only splits. Seer's reader refuses the bundles, so it is asked itself. */
async function readSplitter(chain: Chain, contest: AgentContest, splitter: Splitter, block: Block): Promise<Market> {
  const levels = levelsOf(contest)!;
  const isTop = splitter.id === levels.top.id;
  const wrong = (what: string) => new Stop(`Market ${splitter.id} (${splitter.title}) is not what the contest list says: ${what}. Nothing was sent.`);
  const at = { address: splitter.id, abi: splitterAbi } as const;
  const slots = splitter.tokens.map((_, i) => BigInt(i));
  const read = (contracts: unknown[]) =>
    ask("the contest's bundles", () => chain.client.multicall({ allowFailure: false, blockNumber: block.number, batchSize: 8_192, contracts } as never)) as Promise<unknown[]>;
  const [parent, parentOutcome, count, name, condition, questions, ...rest] = await read([
    { ...at, functionName: "parentMarket" },
    { ...at, functionName: "parentOutcome" },
    { ...at, functionName: "numOutcomes" },
    { ...at, functionName: "marketName" },
    { ...at, functionName: "conditionId" },
    { ...at, functionName: "questionsIds" },
    ...slots.map((i) => ({ ...at, functionName: "wrappedOutcome", args: [i] })),
    ...slots.slice(0, -1).map((i) => ({ ...at, functionName: "outcomes", args: [i] })),
  ]);
  const tokens = rest.slice(0, slots.length).map((token) => (token as [Address])[0].toLowerCase() as Address);
  const outcomes = rest.slice(slots.length) as string[];
  if (isTop ? BigInt(parent as Address) !== 0n : !isTwoStringsEqual(parent as Address, levels.top.id) || parentOutcome !== BigInt(levels.bundles.indexOf(splitter))) throw wrong("it belongs to another market");
  if (count !== BigInt(slots.length - 1) || tokens.join() !== splitter.tokens.join()) throw wrong("it has other tokens");
  if (outcomes.join() !== splitter.names.slice(0, -1).join()) throw wrong("it has other outcomes");
  const ids = questions as Hex[];
  const ctf = { address: chain.info.conditionalTokens, abi: payoutAbi } as const;
  const reality = { address: chain.info.reality, abi: questionAbi } as const;
  const [denominator, ...more] = await read([
    { ...ctf, functionName: "payoutDenominator", args: [condition] },
    ...slots.map((i) => ({ ...ctf, functionName: "payoutNumerators", args: [condition, i] })),
    ...ids.flatMap((id) => (["getFinalizeTS", "isPendingArbitration", "getOpeningTS"] as const).map((functionName) => ({ ...reality, functionName, args: [id] }))),
  ]);
  const states = more.slice(slots.length);
  return {
    id: splitter.id,
    project: splitter.title,
    number: 0,
    name: name as string,
    outcomes: [...splitter.names],
    tokens,
    resolved: (denominator as bigint) > 0n,
    payouts: more.slice(0, slots.length) as bigint[],
    answered: ids.some((_, i) => Number(states[i * 3]) > 0 || states[i * 3 + 1] === true),
    opensForAnswers: BigInt((states[2] as number | undefined) ?? 0),
    level: isTop ? "top" : "bundle",
  };
}

export const isPastEnd = (contest: AgentContest, time: bigint | number) =>
  contest.closes !== undefined && Number(time) >= Date.parse(contest.closes) / 1000;

/**
 * Why no new money may go in, or undefined while it may. `time` is the chain's, not this computer's.
 * One answer closes a whole contest. To close only the market concerned, this is the place to change.
 */
export function closedReason(contest: AgentContest, markets: Market[], time: bigint): string | undefined {
  if (contest.shape === "nested-up-down") {
    const over = markets.filter((market) => market.answered || market.resolved);
    if (over.length) {
      const [{ name }] = over;
      const more = over.length > 1 ? `, and so do ${plural(over.length - 1, "other of its markets", "others of its markets")}` : "";
      return `its question "${clean(name)}" has an answer${more}. This script stops all new trades at the first answer. Selling with it still works, and trading by hand goes on at deep.seer.pm`;
    }
  }
  const resolved = markets.filter((market) => market.resolved).length;
  if (resolved) return `${resolved} of its ${markets.length} markets are already resolved`;
  const answered = markets.filter((market) => market.answered).length;
  if (answered) return `${answered} of its ${markets.length} markets already have an answer`;
  if (isPastEnd(contest, time)) return `it closed on ${contest.closes}`;
  return undefined;
}

/** Amounts a wallet holds, by lowercase token address. */
export type Holdings = Record<string, bigint>;

export async function readHoldings(chain: Chain, who: Address, tokens: Address[], block: Block): Promise<Holdings> {
  const balances = await ask("token balances", () =>
    chain.client.multicall({
      allowFailure: false,
      blockNumber: block.number,
      batchSize: 8_192,
      contracts: tokens.map((address) => ({ address, abi: erc20, functionName: "balanceOf" as const, args: [who] as const })),
    }),
  );
  return Object.fromEntries(tokens.map((token, i) => [token.toLowerCase(), balances[i]]));
}

/** The trade wallet deep.seer.pm uses for this owner: made once, at an address fixed by the owner. */
export function tradeWalletOf(chain: Chain, owner: Address, bytecode = TradeExecutorBytecode) {
  const salt = generateSalt(owner);
  const deploymentData = `${formatBytecode(bytecode)}${encodeAbiParameters([{ type: "address" }], [owner]).slice(2)}` as Hex;
  const address = predictFactoryAddress({ factoryAddress: chain.info.createCall, salt, deploymentData });
  return { address, salt, deploymentData };
}
export const oldTradeWalletOf = (chain: Chain, owner: Address) =>
  tradeWalletOf(chain, owner, OldTradeExecutorBytecode).address;

export const hasCode = async (chain: Chain, address: Address, block?: Block) => {
  const code = await ask("the trade wallet", () => chain.client.getCode({ address, blockNumber: block?.number }));
  return !!code && code !== "0x";
};

interface Pool {
  address: Address;
  fee: number;
  spacing: number;
  token: Address;
  collateral: Address;
  liquidity: bigint;
  tick: number;
}

/**
 * The pools of every Yes and No token, from Uniswap's own factory, so a pool that belongs to other
 * tokens can not get in. `site` is each pool as the website's maths takes it.
 */
export interface Pools {
  /**
   * Pools that can trade, per lowercase token: the contest's own first. That one may have no money at
   * its price, when a trade went to the end of it: it still trades the other way.
   */
  open: Record<string, Pool[]>;
  /** The contest's own pool of a token, with its ticks between the price and every target given. */
  site: Record<string, { pool: PoolInfo; price: number } | undefined>;
}

const tickOf = (price: number) => Math.log(price) / Math.log(1.0001);

/** Prices no pool here gets to while it has money. A swap that is larger than its pool ends there. */
const FARTHEST = 1e9;
const sqrtX96 = (price: number) => BigInt(Math.floor(Math.sqrt(price) * 2 ** 48)) * 2n ** 48n;
/** The tick a pool with this price is in. */
const tickAt = (sqrtPrice: bigint) => {
  let tick = Math.round(tickOf((Number(sqrtPrice) / 2 ** 96) ** 2)) + 2;
  while (BigInt(TickMath.getSqrtRatioAtTick(tick).toString()) > sqrtPrice) tick--;
  return tick;
};

/**
 * The pool itself said no. Anything else is the network: it must not pass for "no price here". The library also
 * calls it a revert when a node says "Internal error": that one brings no data, only the node's own words.
 */
const isRefused = (error: unknown) => {
  const revert = error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!(revert instanceof ContractFunctionRevertedError)) return false;
  return (revert.raw !== undefined && revert.raw !== "0x") || !revert.reason || /revert/i.test(revert.reason);
};

/**
 * The quoter's answer to one exact swap in one pool: what comes out, the price after it, and the gas it
 * takes. Quotes go out several in one call and share its gas. Where that ran out, a quote looks as if
 * the pool had refused it, so a refusal only counts once it was asked alone, with all a transaction may have.
 * One quote that the node can't answer takes the others of its request with it. So they are asked alone too,
 * if the node goes on answering: not when it has too many requests, is behind, or gives nothing at all.
 * What failed for so long that way is given up: more tries would only use up the time of all the others.
 */
const LONG_TRIED_MS = 20_000;
const givenUp = new WeakSet<Error>();
const askQuoter = async (chain: Chain, block: Block, swap: { tokenIn: Address; tokenOut: Address; amountIn: bigint; fee: number; sqrtPriceLimitX96: bigint }) => {
  const read = (own: { gas?: bigint }) =>
    chain.quoter.readContract({
      ...own,
      address: chain.info.uniswapQuoter,
      abi: QuoterV2Abi,
      functionName: "quoteExactInputSingle",
      args: [swap],
      blockNumber: block.number,
    } as never) as Promise<readonly [bigint, bigint, number, bigint]>;
  const start = Date.now();
  const [out, sqrtAfter, , gas] = await read({}).catch(async (error) => {
    const isShortOfGas = error instanceof BaseError && /out of gas|gas limit|gas cap/i.test(`${error.details ?? ""} ${error.message}`);
    const isAnswer = isRefused(error) || isShortOfGas;
    const isOnlyThis = !isAnswer && !isTooMany(error) && !isBehind(error) && (await chain.answers(start));
    if (!isAnswer && !isOnlyThis) throw error;
    return read({ gas: chain.info.maxTxGas }).catch((alone) => {
      if (isOnlyThis && Date.now() - start > LONG_TRIED_MS) givenUp.add(alone);
      throw alone;
    });
  });
  return { out, sqrtAfter, gas };
};

/** Enough to see whether a pool still trades, and too little to move its price. */
const PROBE = 10n ** 15n;

/**
 * A pool without money at its price: was it used up, or was there never any in it? A pool that a trade
 * took to its end still trades the other way. It is given back as it stands at that end, however far
 * its price ran on, because that is where the next trade starts. Undefined if nothing trades there.
 */
async function atItsEnd(chain: Chain, pool: Pool, block: Block): Promise<Pool | undefined> {
  const { token, collateral } = pool;
  const at = { address: pool.address, abi: poolAbi, blockNumber: block.number } as const;
  const inside = await Promise.all(
    [collateral, token].map((address) => chain.client.readContract({ address, abi: erc20, functionName: "balanceOf", args: [pool.address], blockNumber: block.number })),
  );
  const isFirst = token.toLowerCase() < collateral.toLowerCase();
  // With money in it, the pool can buy the token; with tokens in it, it can sell them
  for (const [i, action] of (["sell", "buy"] as const).entries()) {
    if (inside[i] < PROBE) continue;
    const [tokenIn, tokenOut] = action === "sell" ? [token, collateral] : [collateral, token];
    const isRising = (action === "buy") === isFirst;
    const quote = await askQuoter(chain, block, { tokenIn, tokenOut, amountIn: PROBE, fee: pool.fee, sqrtPriceLimitX96: sqrtX96(isRising ? FARTHEST : 1 / FARTHEST) }).catch((error) => {
      if (isRefused(error)) return undefined;
      throw error;
    });
    if (!quote?.out) continue;
    // The trade starts at the first tick with money, which lies between there and the pool's price
    const reached = tickAt(quote.sqrtAfter);
    const step = isRising ? -1 : 1;
    const wordOf = (tick: number) => Math.floor(tick / pool.spacing) >> 8;
    for (let word = wordOf(reached); (wordOf(pool.tick) - word) * step >= 0; word += step) {
      const map = await chain.client.readContract({ ...at, functionName: "tickBitmap", args: [word] });
      const ticks = Array.from({ length: 256 }, (_, bit) => bit).filter((bit) => (map >> BigInt(bit)) & 1n).map((bit) => (word * 256 + bit) * pool.spacing);
      const end = isRising ? ticks.filter((tick) => tick <= reached).pop() : ticks.find((tick) => tick >= reached);
      if (end !== undefined) return { ...pool, tick: end + step };
    }
    return pool;
  }
  return undefined;
}

/** Every pool there is for each token, before any target is known. */
async function readOpenPools(chain: Chain, contest: AgentContest, tokens: { token: Address; collateral: Address }[], block: Block) {
  if (contest.pool !== "uniswap-v3") throw new Stop(`${contest.title} trades in "${clean(contest.pool, 40)}" pools, a type this script does not know yet. Nothing was planned.`);
  const pairs = tokens.flatMap((token) => FEE_TIERS.map((tier) => ({ ...token, ...tier })));
  const addresses = await ask("the pools", () =>
    chain.client.multicall({
      allowFailure: false,
      blockNumber: block.number,
      batchSize: 65_536,
      contracts: pairs.map(({ token, collateral, fee }) => ({ address: chain.info.uniswapFactory, abi: factoryAbi, functionName: "getPool" as const, args: [token, collateral, fee] as const })),
    }),
  );
  const found = pairs.flatMap((pair, i) => (BigInt(addresses[i]) ? [{ ...pair, address: addresses[i] }] : []));
  if (!found.length) throw new Stop(`${contest.title} has no Uniswap v3 pool. Its pools are of a type this script does not know, or not made yet. Nothing was planned.`);
  const states = await ask("the prices", () =>
    Promise.all(
      found.map(async (pool) => {
        const read = { address: pool.address, abi: poolAbi, blockNumber: block.number } as const;
        const [slot0, liquidity] = await Promise.all([
          chain.client.readContract({ ...read, functionName: "slot0" }),
          chain.client.readContract({ ...read, functionName: "liquidity" }),
        ]);
        const state: Pool = { ...pool, liquidity, tick: slot0[1] };
        // Somebody else's pool without money is no loss: it is only taken where it pays more
        return liquidity > 0n ? state : pool.fee === contest.poolFee ? atItsEnd(chain, state, block) : undefined;
      }),
    ),
  );
  const open: Record<string, Pool[]> = {};
  for (const pool of states) if (pool) (open[pool.token] ??= []).push(pool);
  const own = (pool: Pool) => Number(pool.fee === contest.poolFee);
  for (const pools of Object.values(open)) pools.sort((a, b) => own(b) - own(a));
  return open;
}

/**
 * Reads the pools of `markets`. `targetsOf` gives the prices a run may push a token to, so only the
 * part of each pool between its price and those is read: a whole pool is thousands of reads.
 */
export async function readPools(
  chain: Chain,
  contest: AgentContest,
  markets: Market[],
  block: Block,
  targetsOf: (market: Market, side: number, prices: (number | undefined)[]) => number[] = () => [],
): Promise<Pools> {
  const open = await readOpenPools(
    chain,
    contest,
    markets.flatMap(({ id, tokens }) => [YES_INDEX, NO_INDEX].map((side) => ({ token: tokens[side], collateral: moneyOf(contest, id) }))),
    block,
  );
  const ownPool = (token: Address) => open[token]?.find((pool) => pool.fee === contest.poolFee);
  const priceOf = (token: Address, collateral: Address) => {
    const pool = ownPool(token);
    return pool && tickToTokenPrices(pool.tick)[token < collateral ? 0 : 1];
  };
  const site: Pools["site"] = {};
  await ask("the depth of the pools", () =>
    Promise.all(
      markets.flatMap((market) => {
        const collateral = moneyOf(contest, market.id).toLowerCase() as Address;
        return [YES_INDEX, NO_INDEX].map(async (side) => {
          const token = market.tokens[side];
          const pool = ownPool(token);
          if (!pool) return;
          const prices = [priceOf(market.tokens[YES_INDEX], collateral), priceOf(market.tokens[NO_INDEX], collateral)];
          const ends = targetsOf(market, side, prices).map((price) => (token < collateral ? tickOf(price) : -tickOf(price)));
          const clamp = (tick: number) => Math.max(TickMath.MIN_TICK, Math.min(TickMath.MAX_TICK, tick));
          const low = clamp(Math.floor(Math.min(pool.tick, ...ends)) - 2);
          const high = clamp(Math.ceil(Math.max(pool.tick, ...ends)) + 2);
          const word = (tick: number) => Math.floor(tick / pool.spacing) >> 8;
          const read = { address: pool.address, abi: poolAbi, blockNumber: block.number } as const;
          const words = Array.from({ length: word(high) - word(low) + 1 }, (_, i) => word(low) + i);
          const maps = ends.length
            ? await Promise.all(words.map((w) => chain.client.readContract({ ...read, functionName: "tickBitmap", args: [w] })))
            : [];
          const indexes = maps.flatMap((map, i) =>
            Array.from({ length: 256 }, (_, bit) => bit)
              .filter((bit) => (map >> BigInt(bit)) & 1n)
              .map((bit) => (words[i] * 256 + bit) * pool.spacing),
          );
          const ticks = await Promise.all(
            indexes.map(async (tickIdx) => ({
              tickIdx: String(tickIdx),
              liquidityNet: String((await chain.client.readContract({ ...read, functionName: "ticks", args: [tickIdx] }))[1]),
            })),
          );
          // The maths stops at the tick after the target. Ticks further out were not read, so the ends
          // of what was read stand in for them, with nothing changing there.
          for (const edge of [word(low) * 256 * pool.spacing - 1, (word(high) + 1) * 256 * pool.spacing]) {
            ticks.push({ tickIdx: String(clamp(edge)), liquidityNet: "0" });
          }
          site[token] = {
            price: priceOf(token, collateral)!,
            pool: {
              liquidity: String(pool.liquidity),
              tick: String(pool.tick),
              token0: token < collateral ? token : collateral,
              token1: token < collateral ? collateral : token,
              ticks,
              feeTier: String(pool.fee),
            },
          };
        });
      }),
    ),
  );
  return { open, site };
}

/** What a swap does to its pool, beside what it pays. */
export interface QuoteDetail {
  priceBefore: number;
  priceAfter: number;
  /** What the swap itself takes: more, the more of its pool it crosses. */
  gas: bigint;
}
export const quoteDetails = new WeakMap<UniswapQuoteTradeResult, QuoteDetail>();

/** Not a node that failed: there is no pool, or none with enough in it. */
const NO_POOL = "No pool can take this amount";
/** Why a holding is left out of a sale, for the person. */
export const unsoldLine = (name: string, error: unknown) => `${name}: ${isNoPool(error) ? "no pool takes what you hold" : "its price could not be read after several tries"}`;
export const isNoPool = (error: unknown) => error instanceof Error && error.message === NO_POOL;

/**
 * Prices one exact swap. With `fee`, only in the pool of that tier; without, in every open pool of the
 * token, keeping the best: for getting out, any pool that really pays more is welcome. With `ownPrice`,
 * the person's number for this outcome, a trade that goes past it (`numberLimit`) throws.
 */
export function quoterAt(chain: Chain, contest: AgentContest, pools: Pools, block: Block, fee?: number): ZcashLegQuoter {
  // At one block a pool gives the same answer every time, also when it says no: only a failed read is asked
  // again, and not for ever
  const known = new Map<string, ReturnType<typeof askQuoter>>();
  const askOnce = (swap: Parameters<typeof askQuoter>[2]) => {
    const key = Object.values(swap).join();
    const answer = known.get(key) ?? askQuoter(chain, block, swap);
    known.set(key, answer);
    answer.catch((error) => isRefused(error) || givenUp.has(error) || known.delete(key));
    return answer;
  };
  return async (amount, outcomeToken, collateralToken, action, ownPrice) => {
    const collateral = collateralToken.address.toLowerCase();
    const token = outcomeToken.address.toLowerCase() as Address;
    const amountIn = parseUnits(amount, contest.collateral.decimals);
    const [tokenIn, tokenOut] = action === "buy" ? [collateralToken.address, token] : [token, collateralToken.address];
    const limit = ownPrice === undefined ? undefined : numberLimit(action, ownPrice, token < collateral);
    // A swap larger than its pool would walk on through thousands of empty prices, which a node may refuse
    const end = sqrtX96((action === "buy") === (token < collateral) ? FARTHEST : 1 / FARTHEST);
    let isPast = false;
    const open = (pools.open[token] ?? []).filter((pool) => fee === undefined || pool.fee === fee);
    const quotes = await Promise.all(
      open.map(async (pool) => {
        const price = (sqrtPriceLimitX96: bigint) => askOnce({ tokenIn, tokenOut, amountIn, fee: pool.fee, sqrtPriceLimitX96 });
        let isAtLimit = false;
        try {
          let { out, sqrtAfter, gas } = await price(end);
          if (limit?.isPast(sqrtAfter)) {
            // A pool's price runs on once its money is used up. What counts is whether anything is
            // traded past the limit. A pool that is past it already refuses, below.
            isAtLimit = true;
            const all = out;
            ({ out, sqrtAfter, gas } = await price(limit.sqrtPriceX96));
            if (out < all) {
              isPast = true;
              return undefined;
            }
          }
          const ratio = Number(sqrtAfter) / 2 ** 96;
          const price0 = ratio * ratio;
          return { pool, out, gas, isEmptied: sqrtAfter === end, priceAfter: token < collateral ? price0 : 1 / price0 };
        } catch (error) {
          if (isRefused(error)) {
            isPast ||= isAtLimit;
            return undefined;
          }
          throw error;
        }
      }),
    );
    const best = quotes
      .filter((quote) => quote !== undefined && quote.out > 0n)
      // A pool emptied by the trade takes only part of it and still says yes
      .filter((quote) => !quote!.isEmptied)
      // More than one transaction can hold is no way out either
      .filter((quote) => quote!.gas < (chain.info.maxTxGas * 9n) / 10n)
      .reduce((a, b) => (a && a.out >= b!.out ? a : b), undefined);
    if (!best && isPast) throw new OutOfBoundsError();
    if (!best) throw new Error(NO_POOL);
    const result: UniswapQuoteTradeResult = {
      value: best.out,
      decimals: contest.collateral.decimals,
      buyToken: tokenOut,
      sellToken: tokenIn,
      sellAmount: amountIn.toString(),
      swapType: action,
      fee: best.pool.fee,
    };
    // Compared with the price of the contest's own pool, so somebody else's can't make a sale look good
    const usual = open.find((pool) => pool.fee === contest.poolFee) ?? best.pool;
    quoteDetails.set(result, {
      priceBefore: tickToTokenPrices(usual.tick)[token < collateral ? 0 : 1],
      priceAfter: best.priceAfter,
      gas: best.gas,
    });
    return result;
  };
}

export const describePools = (pools: Pools, markets: Market[]) => {
  const without = tradable(markets).filter(({ tokens }) => !pools.site[tokens[YES_INDEX]] || !pools.site[tokens[NO_INDEX]]);
  return without.length ? `${plural(without.length, "market")} without a pool: ${without.map((m) => clean(m.project)).join("; ")}` : "";
};
