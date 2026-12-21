import { config } from "@/config/wagmi";
import type { SeerRef } from "@/utils/seerLinks";
import { getPublicClient, readContracts } from "@wagmi/core";
import { erc20Abi, parseAbi, parseAbiItem, zeroAddress, type Address } from "viem";
import { tradeChain, tradeChains, type TradeChain } from "./chains";
import { readPools } from "./market";
import { isToken0, mainPool, sharePrice, v4PoolId, v4PoolKey, type PoolKey } from "./pools";

const hookReadAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function getOrderId(PoolKey key, int24 tickLower, bool zeroForOne) view returns (uint232)",
  "function getOrderLiquidity(uint232 orderId, address owner) view returns (uint256)",
  "function orderInfos(uint232 orderId) view returns (bool filled, address currency0, address currency1, uint256 currency0Total, uint256 currency1Total, uint128 liquidityTotal)",
]);
const placeEvent = parseAbiItem([
  "event Place(address indexed owner, uint232 indexed orderId, PoolKey key, int24 tickLower, bool zeroForOne, uint128 liquidity)",
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
]);
const stateViewAbi = parseAbi([
  "function getSlot0(bytes32) view returns (uint160, int24, uint24, uint24)",
  "function getLiquidity(bytes32) view returns (uint128)",
]);
const marketAbi = parseAbi([
  "function numOutcomes() view returns (uint256)",
  "function outcomes(uint256) view returns (string)",
  "function wrappedOutcome(uint256) view returns (address, bytes)",
]);

export interface LimitPool {
  key: PoolKey;
  tick: number;
  /** Collateral per share now, in the main pool (see `mainPool`): an order waits for a better one than this */
  price: number;
}

/** The least a pool has to pay out, in collateral, before its price has moved 5% */
const SMALLEST_DEPTH = 1;

/** Anyone can open a pool, with next to nothing in it. Orders would hardly ever fill there. */
const isDeepEnough = (liquidity: bigint, price: number) =>
  (Number(liquidity) / 1e18) * Math.sqrt(price) * (Math.sqrt(1.05) - 1) >= SMALLEST_DEPTH;

/**
 * The pair's limit-order pool, or null where no order is taken: nobody has opened it, it holds next to
 * nothing, or the contest has no pool of its own to tell the price. Orders already placed do not go by it.
 */
export async function readLimitPool(chain: TradeChain, token: Address, collateral: Address): Promise<LimitPool | null> {
  const key = v4PoolKey(chain, token, collateral);
  const pool = { address: chain.v4.stateView, abi: stateViewAbi, args: [v4PoolId(key)] } as const;
  const [[[sqrtPriceX96, tick], liquidity], pools] = await Promise.all([
    readContracts(config, {
      allowFailure: false,
      contracts: [
        { ...pool, chainId: chain.id as never, functionName: "getSlot0" },
        { ...pool, chainId: chain.id as never, functionName: "getLiquidity" },
      ],
    }),
    readPools(chain, token, collateral),
  ]);
  const main = mainPool(pools);
  const outcomeIsToken0 = isToken0(token, collateral);
  if (!main || sqrtPriceX96 === 0n || !isDeepEnough(liquidity, sharePrice(sqrtPriceX96, outcomeIsToken0))) return null;
  return { key, tick, price: sharePrice(main.sqrtPriceX96, outcomeIsToken0) };
}

/** An order the trade wallet still has tokens in: waiting, or filled and not withdrawn */
export interface PlacedOrder {
  chainId: number;
  id: bigint;
  key: PoolKey;
  tick: number;
  zeroForOne: boolean;
  isFilled: boolean;
  liquidity: bigint;
}

/** What the orders hold for their owner at this moment; those cancelled or withdrawn are left out */
async function readState(
  chain: TradeChain,
  owner: Address,
  placed: Omit<PlacedOrder, "isFilled" | "liquidity">[],
): Promise<PlacedOrder[]> {
  if (!placed.length) return [];
  const hook = { address: chain.v4.pool.hooks, abi: hookReadAbi } as const;
  const chainId = chain.id as never;
  const [liquidities, infos] = await Promise.all([
    readContracts(config, {
      allowFailure: false,
      contracts: placed.map(({ id }) => ({ ...hook, chainId, functionName: "getOrderLiquidity" as const, args: [id, owner] as const })),
    }),
    readContracts(config, {
      allowFailure: false,
      contracts: placed.map(({ id }) => ({ ...hook, chainId, functionName: "orderInfos" as const, args: [id] as const })),
    }),
  ]);
  return placed
    .map((order, i) => ({ ...order, liquidity: liquidities[i], isFilled: infos[i][0] }))
    .filter((order) => order.liquidity > 0n);
}

/** One order as it is now, or undefined once nothing is left in it */
export const readOrder = async (order: PlacedOrder, owner: Address) =>
  (await readState(tradeChain(order.chainId)!, owner, [order]))[0] as PlacedOrder | undefined;

/** The orders this owner ever placed on a chain, from the hook's own events */
async function searchOrders(chain: TradeChain, owner: Address) {
  const logs = await getPublicClient(config, { chainId: chain.id as never })!.getLogs({
    address: chain.v4.pool.hooks,
    event: placeEvent,
    args: { owner },
    fromBlock: chain.v4.ordersFrom,
    strict: true,
  });
  // Placing twice at one price adds to the same order
  const byId = new Map(
    logs.map(({ args }) => [
      args.orderId,
      { chainId: chain.id, id: args.orderId, key: { ...args.key }, tick: args.tickLower, zeroForOne: args.zeroForOne },
    ]),
  );
  return [...byId.values()];
}

/**
 * Where a filled order was, worked out from what it got: `amount0` and `amount1` are what the hook took
 * out of the pool for it. Nearly all is in the one token; of the other there can be a crumb, from fees.
 */
export function filledTick(spacing: number, amount0: bigint, amount1: bigint, liquidity: bigint) {
  const zeroForOne = amount1 > amount0;
  const width = 1.0001 ** (spacing / 2);
  const low = zeroForOne ? Number(amount1) / Number(liquidity) / (width - 1) : (Number(liquidity) / Number(amount0)) * (1 - 1 / width);
  const tick = Math.round((2 * Math.log(low)) / Math.log(1.0001) / spacing) * spacing;
  return Number.isFinite(tick) ? { tick, zeroForOne } : undefined;
}

/** Orders or price steps asked about in one read: what a free provider takes, and answers in seconds */
const PAGE = 1000;
/** Prices from 0.0001 to 10,000: an order's step is looked for between these */
const FAR_TICK = 92_160;

/**
 * The same orders without that search, which goes back to the hook's first block and which not every
 * provider does. The hook numbers its orders from 1 up, so each is asked what it holds for this owner.
 * Where in its pool an order waits is asked of the price steps, and a filled one tells by what it got.
 */
export async function ordersByNumber(chain: TradeChain, owner: Address): Promise<PlacedOrder[]> {
  const client = getPublicClient(config, { chainId: chain.id as never })!;
  const hook = { address: chain.v4.pool.hooks, abi: hookReadAbi } as const;
  const whole = { allowFailure: false, batchSize: 2 ** 20 } as const;
  const mine: { id: bigint; liquidity: bigint }[] = [];
  for (let first = 1n, isMore = true; isMore; first += BigInt(PAGE)) {
    const ids = Array.from({ length: PAGE }, (_, i) => first + BigInt(i));
    const [held, [last]] = await Promise.all([
      client.multicall({ ...whole, contracts: ids.map((id) => ({ ...hook, functionName: "getOrderLiquidity" as const, args: [id, owner] as const })) }),
      client.multicall({ ...whole, contracts: [{ ...hook, functionName: "orderInfos", args: [ids[PAGE - 1]] }] }),
    ]);
    held.forEach((liquidity, i) => {
      if (liquidity > 0n) mine.push({ id: ids[i], liquidity });
    });
    isMore = last[2] !== zeroAddress;
  }
  if (!mine.length) return [];
  const infos = await client.multicall({ ...whole, contracts: mine.map(({ id }) => ({ ...hook, functionName: "orderInfos" as const, args: [id] as const })) });
  const { tickSpacing } = chain.v4.pool;
  const steps = Array.from({ length: (2 * FAR_TICK) / tickSpacing }, (_, i) => -FAR_TICK + i * tickSpacing);
  /** Order number to its place, for the orders waiting in one pool now */
  const readWaiting = async (key: PoolKey) => {
    const places = [true, false].flatMap((zeroForOne) => steps.map((tick) => ({ tick, zeroForOne })));
    const pages = Array.from({ length: Math.ceil(places.length / PAGE) }, (_, i) => places.slice(i * PAGE, (i + 1) * PAGE));
    const ids = await Promise.all(
      pages.map((page) =>
        client.multicall({ ...whole, contracts: page.map(({ tick, zeroForOne }) => ({ ...hook, functionName: "getOrderId" as const, args: [key, tick, zeroForOne] as const })) }),
      ),
    );
    return new Map(ids.flat().map((id, i) => [id, places[i]]));
  };
  const waiting = new Map<string, ReturnType<typeof readWaiting>>();
  return Promise.all(
    mine.map(async ({ id, liquidity }, i) => {
      const [isFilled, currency0, currency1, total0, total1, all] = infos[i];
      const key = { currency0, currency1, ...chain.v4.pool };
      const pool = v4PoolId(key);
      if (!isFilled && !waiting.has(pool)) waiting.set(pool, readWaiting(key));
      const place = isFilled ? filledTick(tickSpacing, total0, total1, all) : (await waiting.get(pool)!).get(id);
      // Filled between the two reads, most likely: an order is never left out without a word
      if (!place) throw new Error(`Order ${id} was not found in its pool.`);
      return { chainId: chain.id, id, key, ...place, isFilled, liquidity };
    }),
  );
}

/** Every order of this owner, on every chain the box trades on, whichever contest it is for. No indexer to be late or down. */
export async function readOrders(owner: Address): Promise<PlacedOrder[]> {
  const perChain = await Promise.all(
    tradeChains().map(async (chain) => {
      const placed = await searchOrders(chain, owner).catch(() => undefined);
      return placed ? readState(chain, owner, placed) : ordersByNumber(chain, owner);
    }),
  );
  return perChain.flat().sort((a, b) => Number(b.isFilled) - Number(a.isFilled) || Number(b.id - a.id));
}

/** Outcome token (lower case) to the name this page has for it */
export type OutcomeNames = Record<string, { outcome: string; market?: string }>;

/** The names behind the tokens of these rows' markets: all their outcomes, as the chain lists them */
export async function readOutcomeNames(rows: { name: string; seer: SeerRef }[]): Promise<OutcomeNames> {
  const markets = new Map(rows.map((row) => [row.seer.id.toLowerCase(), row]));
  const perMarket = [...markets.values()].filter((row) => tradeChain(row.seer.chainId));
  if (!perMarket.length) return {};
  const at = ({ seer }: { seer: SeerRef }) => ({ address: seer.id as Address, abi: marketAbi }) as const;
  const counts = await readContracts(config, {
    allowFailure: false,
    contracts: perMarket.map((row) => ({ ...at(row), chainId: row.seer.chainId as never, functionName: "numOutcomes" as const })),
  });
  const outcomes = perMarket.flatMap((row, i) =>
    Array.from({ length: Number(counts[i]) }, (_, index) => ({ row, index, isOnlyRow: rows.filter((r) => r.seer.id === row.seer.id).length === 1 })),
  );
  const [names, tokens] = await Promise.all([
    readContracts(config, {
      allowFailure: false,
      contracts: outcomes.map(({ row, index }) => ({
        ...at(row), chainId: row.seer.chainId as never, functionName: "outcomes" as const, args: [BigInt(index)] as const,
      })),
    }),
    readContracts(config, {
      allowFailure: false,
      contracts: outcomes.map(({ row, index }) => ({
        ...at(row), chainId: row.seer.chainId as never, functionName: "wrappedOutcome" as const, args: [BigInt(index)] as const,
      })),
    }),
  ]);
  return Object.fromEntries(
    outcomes.map(({ row, isOnlyRow }, i) => [
      tokens[i][0].toLowerCase(),
      // A market with a row of its own is named by that row; one with a row per outcome by the outcome
      { outcome: names[i], market: isOnlyRow ? row.name : undefined },
    ]),
  );
}

/** The tokens' own names, where a page has none for them: its figures could not be loaded */
export async function readTokenNames(tokens: { chainId: number; token: Address }[]): Promise<OutcomeNames> {
  const names = await readContracts(config, {
    allowFailure: false,
    contracts: tokens.map(({ chainId, token }) => ({ address: token, abi: erc20Abi, chainId: chainId as never, functionName: "name" as const })),
  });
  return Object.fromEntries(tokens.map(({ token }, i) => [token.toLowerCase(), { outcome: names[i] }]));
}
