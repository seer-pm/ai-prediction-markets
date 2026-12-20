import { config } from "@/config/wagmi";
import type { SeerRef } from "@/utils/seerLinks";
import { getPublicClient, readContracts } from "@wagmi/core";
import { parseAbi, parseAbiItem, type Address } from "viem";
import { tradeChain, tradeChains, type TradeChain } from "./chains";
import { readPools } from "./market";
import { isToken0, mainPool, sharePrice, v4PoolId, v4PoolKey, type PoolKey } from "./pools";

const hookReadAbi = parseAbi([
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

/** The pair's limit-order pool, or null while nobody has opened it or it holds no liquidity */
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
  if (!main || sqrtPriceX96 === 0n || liquidity === 0n) return null;
  return { key, tick, price: sharePrice(main.sqrtPriceX96, isToken0(token, collateral)) };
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

/**
 * Every order of this owner, on every chain the box trades on, whichever contest it is for. From the
 * hook's own events and state: no indexer to be late or down.
 */
export async function readOrders(owner: Address): Promise<PlacedOrder[]> {
  const perChain = await Promise.all(
    tradeChains().map(async (chain) => {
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
      return readState(chain, owner, [...byId.values()]);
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
