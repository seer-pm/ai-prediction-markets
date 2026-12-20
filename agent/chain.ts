import { MarketViewAbi } from "@/abis/MarketViewAbi";
import { QuoterV2Abi } from "@/abis/QuoterV2Abi";
import { OldTradeExecutorBytecode, TradeExecutorBytecode } from "@/abis/TradeExecutorAbi";
import { generateSalt, predictFactoryAddress } from "@/lib/on-chain/tradeWalletAddress";
import type { ZcashLegQuoter } from "@/lib/trade/planZcashQuotes";
import type { PoolInfo, UniswapQuoteTradeResult } from "@/types";
import { numberLimit, OutOfBoundsError } from "@/lib/trade/ownNumber";
import { formatBytecode, isTwoStringsEqual, tickToTokenPrices } from "@/utils/common";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import { ZCASH_ROUNDS } from "@/utils/zcashRounds";
import { TickMath } from "@uniswap/v3-sdk";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  encodeAbiParameters,
  http,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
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
  rpc: string;
}

/** Connects, and refuses a node that is on another chain than the contest. */
export async function connect(chainId: number, rpcUrl: string | undefined): Promise<Chain> {
  const info = CHAINS[chainId];
  if (!info) throw new Stop(`This script does not know chain ${chainId} yet, so it cannot trade there.`);
  const rpc = rpcUrl || info.rpc;
  if (rpcUrl) {
    hide(rpcUrl);
    // An error can quote the part that holds the key without the rest
    for (const part of rpcUrl.split(/[/?&=#:@]+/)) if (part.length >= 16) hide(part);
  }
  const client = createPublicClient({
    chain: viemChain(info),
    // Nothing the node answers may send this script to another address: no redirects, and no "ask
    // there instead" (EIP-3668), which viem follows unless told not to
    transport: http(rpc, { timeout: 20_000, retryCount: 6, retryDelay: 400, fetchOptions: { redirect: "error" } }),
    ccipRead: false,
    batch: { multicall: { batchSize: 4_096, wait: 10 } },
  }) as PublicClient;
  const actual = await ask(`connect to ${info.name}`, () => client.getChainId());
  if (actual !== chainId) {
    throw new Stop(`Wrong chain: the contest is on ${info.name} (${chainId}), but the RPC address answers for chain ${actual}.`);
  }
  return { info, client, rpc };
}

/** A read that failed every retry, said without the node's address or a page of detail. */
export async function ask<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Stop) throw error;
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
}

/** The contest's markets as the chain has them; stops if one is not what the contest list says. */
export async function readMarkets(chain: Chain, contest: AgentContest, block: Block): Promise<Market[]> {
  if (contest.shape !== "yes-no") throw new Stop(`${contest.title}: this script does not know "${contest.shape}" markets yet.`);
  const ballot = ZCASH_ROUNDS[contest.round].markets;
  const read = await ask("the contest's markets", () =>
    chain.client.multicall({
      allowFailure: false,
      blockNumber: block.number,
      batchSize: 0,
      contracts: ballot.map(({ address }) => ({
        address: chain.info.marketView,
        abi: MarketViewAbi,
        functionName: "getMarket" as const,
        args: [chain.info.marketFactory, address] as const,
      })),
    }),
  );
  return read.map((market, i) => {
    const { title, address, id } = ballot[i];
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

/** Why no new money may go in, or undefined while it may. `time` is the chain's, not this computer's. */
export function closedReason(contest: AgentContest, markets: Market[], time: bigint): string | undefined {
  const resolved = markets.filter((market) => market.resolved).length;
  if (resolved) return `${resolved} of its ${markets.length} markets are already resolved`;
  const answered = markets.filter((market) => market.answered).length;
  if (answered) return `${answered} of its ${markets.length} markets already have an answer`;
  if (Number(time) >= Date.parse(contest.closes) / 1000) return `it closed on ${contest.closes}`;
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
  liquidity: bigint;
  tick: number;
}

/**
 * The pools of every Yes and No token, from Uniswap's own factory, so a pool that belongs to other
 * tokens can not get in. `site` is each pool as the website's maths takes it.
 */
export interface Pools {
  /** Pools with money in them, per lowercase token: the contest's own first. */
  open: Record<string, Pool[]>;
  /** The contest's own pool of a token, with its ticks between the price and every target given. */
  site: Record<string, { pool: PoolInfo; price: number } | undefined>;
}

const tickOf = (price: number) => Math.log(price) / Math.log(1.0001);

/** Every pool there is for each token, before any target is known. */
async function readOpenPools(chain: Chain, contest: AgentContest, tokens: Address[], block: Block) {
  if (contest.pool !== "uniswap-v3") throw new Stop(`${contest.title} trades in "${clean(contest.pool, 40)}" pools, a type this script does not know yet. Nothing was planned.`);
  const collateral = contest.collateral.address;
  const pairs = tokens.flatMap((token) => FEE_TIERS.map((tier) => ({ token, ...tier })));
  const addresses = await ask("the pools", () =>
    chain.client.multicall({
      allowFailure: false,
      blockNumber: block.number,
      batchSize: 8_192,
      contracts: pairs.map(({ token, fee }) => ({ address: chain.info.uniswapFactory, abi: factoryAbi, functionName: "getPool" as const, args: [token, collateral, fee] as const })),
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
        return { ...pool, liquidity, tick: slot0[1] };
      }),
    ),
  );
  const open: Record<string, Pool[]> = {};
  for (const pool of states) if (pool.liquidity > 0n) (open[pool.token] ??= []).push(pool);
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
  const collateral = contest.collateral.address.toLowerCase() as Address;
  const open = await readOpenPools(chain, contest, markets.flatMap(({ tokens }) => [tokens[YES_INDEX], tokens[NO_INDEX]]), block);
  const ownPool = (token: Address) => open[token]?.find((pool) => pool.fee === contest.poolFee);
  const priceOf = (token: Address) => {
    const pool = ownPool(token);
    return pool && tickToTokenPrices(pool.tick)[token < collateral ? 0 : 1];
  };
  const site: Pools["site"] = {};
  await ask("the depth of the pools", () =>
    Promise.all(
      markets.flatMap((market) =>
        [YES_INDEX, NO_INDEX].map(async (side) => {
          const token = market.tokens[side];
          const pool = ownPool(token);
          if (!pool) return;
          const prices = [priceOf(market.tokens[YES_INDEX]), priceOf(market.tokens[NO_INDEX])];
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
            price: priceOf(token)!,
            pool: {
              liquidity: String(pool.liquidity),
              tick: String(pool.tick),
              token0: token < collateral ? token : collateral,
              token1: token < collateral ? collateral : token,
              ticks,
              feeTier: String(pool.fee),
            },
          };
        }),
      ),
    ),
  );
  return { open, site };
}

/** What a swap does to its pool, beside what it pays. */
export interface QuoteDetail {
  priceBefore: number;
  priceAfter: number;
}
export const quoteDetails = new WeakMap<UniswapQuoteTradeResult, QuoteDetail>();

/**
 * Prices one exact swap. With `fee`, only in the pool of that tier; without, in every open pool of the
 * token, keeping the best: for getting out, any pool that really pays more is welcome. With `ownPrice`,
 * the person's number for this outcome, a trade that goes past it (`numberLimit`) throws.
 */
export function quoterAt(chain: Chain, contest: AgentContest, pools: Pools, block: Block, fee?: number): ZcashLegQuoter {
  const collateral = contest.collateral.address.toLowerCase();
  return async (amount, outcomeToken, _collateralToken, action, ownPrice) => {
    const token = outcomeToken.address.toLowerCase() as Address;
    const amountIn = parseUnits(amount, contest.collateral.decimals);
    const [tokenIn, tokenOut] = action === "buy" ? [contest.collateral.address, token] : [token, contest.collateral.address];
    const limit = ownPrice === undefined ? undefined : numberLimit(action, ownPrice, token < collateral);
    let isPast = false;
    const open = (pools.open[token] ?? []).filter((pool) => fee === undefined || pool.fee === fee);
    const quotes = await Promise.all(
      open.map(async (pool) => {
        const price = (sqrtPriceLimitX96: bigint) =>
          chain.client.readContract({
            address: chain.info.uniswapQuoter,
            abi: QuoterV2Abi,
            functionName: "quoteExactInputSingle",
            args: [{ tokenIn, tokenOut, amountIn, fee: pool.fee, sqrtPriceLimitX96 }],
            blockNumber: block.number,
          } as never) as Promise<readonly [bigint, bigint, number, bigint]>;
        let isAtLimit = false;
        try {
          let [out, sqrtAfter] = await price(0n);
          if (limit?.isPast(sqrtAfter)) {
            // A pool's price runs on once its money is used up. What counts is whether anything is
            // traded past the limit. A pool that is past it already refuses, below.
            isAtLimit = true;
            const all = out;
            [out, sqrtAfter] = await price(limit.sqrtPriceX96);
            if (out < all) {
              isPast = true;
              return undefined;
            }
          }
          const ratio = Number(sqrtAfter) / 2 ** 96;
          const price0 = ratio * ratio;
          return { pool, out, priceAfter: token < collateral ? price0 : 1 / price0 };
        } catch (error) {
          // The pool said no. Anything else is the network: it must not pass for "no price here".
          if (error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError)) {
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
      .filter((quote) => quote!.priceAfter > 1e-9 && quote!.priceAfter < 1e9)
      .reduce((a, b) => (a && a.out >= b!.out ? a : b), undefined);
    if (!best && isPast) throw new OutOfBoundsError();
    if (!best) throw new Error("No pool can take this amount");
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
    });
    return result;
  };
}

export const describePools = (pools: Pools, markets: Market[]) => {
  const without = markets.filter(({ tokens }) => !pools.site[tokens[YES_INDEX]] || !pools.site[tokens[NO_INDEX]]);
  return without.length ? `${plural(without.length, "market")} without a pool: ${without.map((m) => clean(m.project)).join("; ")}` : "";
};
