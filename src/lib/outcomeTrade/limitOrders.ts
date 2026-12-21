import { TickMath } from "@uniswap/v3-sdk";
import { encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex } from "viem";
import type { TradeChain } from "./chains";
import type { PlacedOrder } from "./orderBook";
import type { PoolKey, Side } from "./pools";

/**
 * A limit order in Seer's v4 pools: liquidity in one tick step on the far side of the price, which
 * the pool's hook takes out again, changed into the other token, once the price has crossed it. It
 * belongs to whoever places it, so here to the trade wallet. Nothing in this file reads the chain.
 */

export const hookAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function placeOrder(PoolKey key, int24 tick, bool zeroForOne, uint128 liquidity)",
  "function cancelOrder(PoolKey key, int24 tickLower, bool zeroForOne, address to)",
  "function withdraw(uint232 orderId, address to) returns (uint256 amount0, uint256 amount1)",
]);

const Q96 = 2n ** 96n;
const root = (tick: number) => BigInt(TickMath.getSqrtRatioAtTick(tick).toString());

const divUp = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** The two tokens that `liquidity` in one tick step is worth, before and after the price crosses it */
export function orderAmounts(tick: number, spacing: number, liquidity: bigint) {
  const [low, high] = [root(tick), root(tick + spacing)];
  return { amount0: (liquidity * Q96 * (high - low)) / (low * high), amount1: (liquidity * (high - low)) / Q96 };
}

/** Collateral per share for an order in this tick step, once all of it has filled */
export const stepPrice = (tick: number, spacing: number, outcomeIsToken0: boolean) =>
  1.0001 ** ((outcomeIsToken0 ? 1 : -1) * (tick + spacing / 2));

/** Whether an order pays with the pool's first token */
export const paysToken0 = (side: Side, outcomeIsToken0: boolean) => (side === "sell") === outcomeIsToken0;

/** The hook takes an order only on the far side of the price: it must wait, never fill at once */
export const isWaiting = (tick: number, spacing: number, zeroForOne: boolean, currentTick: number) =>
  zeroForOne ? tick > currentTick : tick + spacing <= currentTick;

/** The step nearest to the price that still waits there */
const nearestWaitingTick = (spacing: number, zeroForOne: boolean, currentTick: number) =>
  zeroForOne ? (Math.floor(currentTick / spacing) + 1) * spacing : (Math.floor(currentTick / spacing) - 1) * spacing;

/** Whether an order at this price waits for something better than trading now gives */
export const isBetter = (side: Side, price: number, now: number) => (side === "buy" ? price <= now : price >= now);

/**
 * The highest price a buy can wait at now, or the lowest a sale can: it has to wait in the pool it is
 * placed in, and be no worse than `now`, the price to trade at without waiting.
 */
export function priceBound(side: Side, spacing: number, outcomeIsToken0: boolean, currentTick: number, now: number) {
  const inPool = stepPrice(nearestWaitingTick(spacing, paysToken0(side, outcomeIsToken0), currentTick), spacing, outcomeIsToken0);
  return side === "buy" ? Math.min(inPool, now) : Math.max(inPool, now);
}

/** From here on a price that moved is worth a warning: 0.05 is 5% */
const BIG_MOVE = 0.05;

/**
 * The earlier price to hold the one now against, when it has since moved a lot the way that makes an
 * order dear: up for a buy, down for a sale. One trade does that to a small pool, for a moment.
 */
export function movedFrom(side: Side, now: number, earlier: number[] = []) {
  if (!earlier.length) return undefined;
  const before = side === "buy" ? Math.min(...earlier) : Math.max(...earlier);
  return (side === "buy" ? now > before * (1 + BIG_MOVE) : now < before * (1 - BIG_MOVE)) ? before : undefined;
}

/** Pools take orders in price steps. The one picked never pays more than asked for, nor sells for less. */
export function tickFor(side: Side, price: number, spacing: number, outcomeIsToken0: boolean) {
  const middle = (outcomeIsToken0 ? 1 : -1) * (Math.log(price) / Math.log(1.0001));
  const step = (middle - spacing / 2) / spacing;
  // A price copied from the screen is that step's own, give or take its last digit
  const near = Math.round(step);
  if (Math.abs(step - near) < 1e-6) return near * spacing || 0;
  return ((side === "buy") === outcomeIsToken0 ? Math.floor(step) : Math.ceil(step)) * spacing || 0;
}

export interface LimitPlan {
  side: Side;
  key: PoolKey;
  tick: number;
  zeroForOne: boolean;
  liquidity: bigint;
  /** What leaves the trade wallet when it is placed, and what comes back once it has filled */
  pay: bigint;
  get: bigint;
  /** Collateral per share: the pool's own step for the price that was asked for */
  price: number;
}

/** An order for `shares` at `price`. Undefined when it is too small to exist in the pool. */
export function planOrder(order: { side: Side; key: PoolKey; token: Address; price: number; shares: bigint }) {
  const { side, key, token, price, shares } = order;
  const outcomeIsToken0 = token.toLowerCase() === key.currency0.toLowerCase();
  const tick = tickFor(side, price, key.tickSpacing, outcomeIsToken0);
  const [low, high] = [root(tick), root(tick + key.tickSpacing)];
  const [top, bottom] = outcomeIsToken0 ? [shares * low * high, Q96 * (high - low)] : [shares * Q96, high - low];
  // Never sells more shares than asked for, nor buys fewer
  const liquidity = side === "buy" ? divUp(top, bottom) : top / bottom;
  const { amount0, amount1 } = orderAmounts(tick, key.tickSpacing, liquidity);
  const zeroForOne = paysToken0(side, outcomeIsToken0);
  // The pool rounds what it takes up
  const pay = zeroForOne ? amount0 + 1n : amount1 + 1n;
  const plan: LimitPlan = {
    side,
    key,
    tick,
    zeroForOne,
    liquidity,
    pay: side === "sell" && pay > shares ? shares : pay,
    get: zeroForOne ? amount1 : amount0,
    price: stepPrice(tick, key.tickSpacing, outcomeIsToken0),
  };
  return liquidity > 0n && plan.get > 0n ? plan : undefined;
}

export interface LimitOrder extends PlacedOrder {
  side: Side;
  /** The outcome token it buys or sells */
  token: Address;
  /** What the order comes to, in both tokens, when it fills whole */
  shares: bigint;
  collateral: bigint;
  price: number;
}

/** Undefined for a pair that is not an outcome against the chain's collateral */
export function describeOrder(chain: TradeChain, placed: PlacedOrder): LimitOrder | undefined {
  const { key, tick, zeroForOne, liquidity } = placed;
  const collateral = chain.collateral.address.toLowerCase();
  const pair = [key.currency0.toLowerCase(), key.currency1.toLowerCase()];
  if (!pair.includes(collateral)) return undefined;
  const outcomeIsToken0 = pair[1] === collateral;
  const { amount0, amount1 } = orderAmounts(tick, key.tickSpacing, liquidity);
  return {
    ...placed,
    side: zeroForOne === outcomeIsToken0 ? "sell" : "buy",
    token: outcomeIsToken0 ? key.currency0 : key.currency1,
    shares: outcomeIsToken0 ? amount0 : amount1,
    collateral: outcomeIsToken0 ? amount1 : amount0,
    price: stepPrice(tick, key.tickSpacing, outcomeIsToken0),
  };
}

/** Whether the order holds shares now (they wait to be sold, or were bought), and not collateral */
export const holdsShares = ({ side, isFilled }: LimitOrder) => (side === "sell") !== isFilled;

type Call = { to: Address; data: Hex };

export function placeCalls(plan: LimitPlan): Call[] {
  const token = plan.zeroForOne ? plan.key.currency0 : plan.key.currency1;
  const approve = (amount: bigint) => ({
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [plan.key.hooks, amount] }),
  });
  return [
    approve(plan.pay),
    {
      to: plan.key.hooks,
      data: encodeFunctionData({
        abi: hookAbi,
        functionName: "placeOrder",
        args: [plan.key, plan.tick, plan.zeroForOne, plan.liquidity],
      }),
    },
    // The pool can take a hair less than that, and no approval is left behind
    approve(0n),
  ];
}

/** Back to the trade wallet: what waits in an open order, or what a filled one became */
export const takeBackCalls = (order: LimitOrder, holder: Address): Call[] => [
  {
    to: order.key.hooks,
    data: order.isFilled
      ? encodeFunctionData({ abi: hookAbi, functionName: "withdraw", args: [order.id, holder] })
      : encodeFunctionData({
          abi: hookAbi,
          functionName: "cancelOrder",
          args: [order.key, order.tick, order.zeroForOne, holder],
        }),
  },
];

