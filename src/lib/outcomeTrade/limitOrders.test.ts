import { decodeFunctionData, erc20Abi, parseUnits, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { tradeChain } from "./chains";
import {
  describeOrder, holdsShares, hookAbi, isBetter, isWaiting, movedFrom, orderAmounts, placeCalls, planOrder, priceBound, stepPrice, takeBackCalls, tickFor,
} from "./limitOrders";
import { v4PoolKey, type Side } from "./pools";

const chain = tradeChain(10)!;
const LOW = "0x1111111111111111111111111111111111111111" as Address;
const HIGH = "0xffffffffffffffffffffffffffffffffffffffff" as Address;
const e18 = (n: string) => parseUnits(n, 18);
const num = (n: bigint) => Number(n) / 1e18;
const tickAt = (price: number, isToken0: boolean) => Math.floor(((isToken0 ? 1 : -1) * Math.log(price)) / Math.log(1.0001));

// The outcome on either side of the pair: LOW is token0 against sUSDS, HIGH is token1
const CASES = [LOW, HIGH].flatMap((token) => (["buy", "sell"] as Side[]).map((side) => ({ token, side, isToken0: token === LOW })));

describe.each(CASES)("a $side with the outcome as token0: $isToken0", ({ token, side, isToken0 }) => {
  const key = v4PoolKey(chain, token, chain.collateral.address);

  it("never pays more than asked for, nor sells for less, and is at most one step away", () => {
    for (let price = 0.013; price < 0.99; price += 0.0137) {
      const plan = planOrder({ side, key, token, price, shares: e18("25") })!;
      const real = side === "buy" ? num(plan.pay) / num(plan.get) : num(plan.get) / num(plan.pay);
      expect(real).toBeCloseTo(plan.price, 6);
      const off = side === "buy" ? price / plan.price : plan.price / price;
      expect(off).toBeGreaterThan(0.999999);
      expect(off).toBeLessThan(1.0061);
      expect(plan.tick % key.tickSpacing).toBeCloseTo(0);
    }
  });

  it("is for the shares asked for: a sale takes no more, a buy gets no fewer", () => {
    // Balances down to the last unit, at many prices: the rounding differs for each
    const balances = Array.from({ length: 400 }, (_, i) => 10_000_000_000_000_000n + BigInt(i) ** 3n * 7_919_000_000_000_037n);
    for (const [i, shares] of [...["0.01", "1", "5.925823273770238598", "123456.789"].map(e18), ...balances].entries()) {
      const plan = planOrder({ side, key, token, price: 0.02 + (i % 96) / 100, shares })!;
      const mine = side === "sell" ? plan.pay : plan.get;
      expect(side === "sell" ? mine <= shares : mine >= shares).toBe(true);
      expect(Number(mine - shares)).toBeLessThan(1e6);
      expect(Number(mine - shares)).toBeGreaterThan(-1e6);
    }
  });

  it("waits on the far side of the price, up to the bound and no closer", () => {
    for (const now of [0.5, 0.0421, 0.93]) {
      const currentTick = tickAt(now, isToken0);
      const bound = priceBound(side, key.tickSpacing, isToken0, currentTick, now);
      expect(side === "buy" ? bound < now : bound > now).toBe(true);
      const at = (price: number) => {
        const plan = planOrder({ side, key, token, price, shares: e18("1") })!;
        return isWaiting(plan.tick, key.tickSpacing, plan.zeroForOne, currentTick);
      };
      expect(at(bound)).toBe(true);
      expect(at(side === "buy" ? bound * 0.8 : Math.min(bound * 1.05, 0.999))).toBe(true);
      expect(at(side === "buy" ? bound * 1.0065 : bound / 1.0065)).toBe(false);
    }
  });

  it("is never worse than trading now, when the pool it waits in has a price of its own", () => {
    const bought = side === "buy";
    const currentTick = tickAt(bought ? 0.7 : 0.3, isToken0);
    expect(priceBound(side, key.tickSpacing, isToken0, currentTick, 0.5)).toBe(0.5);
    expect(isBetter(side, bought ? 0.49 : 0.51, 0.5)).toBe(true);
    expect(isBetter(side, bought ? 0.51 : 0.49, 0.5)).toBe(false);
    // A pool on the other side of that price sets the bound itself
    const own = priceBound(side, key.tickSpacing, isToken0, tickAt(bought ? 0.4 : 0.6, isToken0), 0.5);
    expect(bought ? own < 0.4 : own > 0.6).toBe(true);
  });

  it("gives back the step of a price shown on screen", () => {
    for (const tick of [-6000, -60, 0, 60, 12000]) {
      expect(tickFor(side, stepPrice(tick, key.tickSpacing, isToken0), key.tickSpacing, isToken0)).toBe(tick);
    }
  });

  it("is read back from the chain as what was placed, before and after it fills", () => {
    const plan = planOrder({ side, key, token, price: 0.4, shares: e18("10") })!;
    const placed = { chainId: 10, id: 7n, key, tick: plan.tick, zeroForOne: plan.zeroForOne, liquidity: plan.liquidity };
    const open = describeOrder(chain, { ...placed, isFilled: false })!;
    expect(open).toMatchObject({ side, token, isFilled: false });
    expect(num(open.shares)).toBeCloseTo(10, 6);
    expect(num(open.collateral)).toBeCloseTo(10 * plan.price, 6);
    expect(holdsShares(open)).toBe(side === "sell");
    expect(holdsShares({ ...open, isFilled: true })).toBe(side === "buy");
  });

  it("is placed by the trade wallet's three calls, with no approval left", () => {
    const plan = planOrder({ side, key, token, price: 0.4, shares: e18("10") })!;
    const [approve, place, clear] = placeCalls(plan);
    const payToken = side === "buy" ? chain.collateral.address : token;
    expect([approve.to, place.to, clear.to].map((a) => a.toLowerCase())).toEqual(
      [payToken, key.hooks, payToken].map((a) => a.toLowerCase()),
    );
    expect(decodeFunctionData({ abi: erc20Abi, data: approve.data }).args![1]).toBe(plan.pay);
    expect(decodeFunctionData({ abi: erc20Abi, data: clear.data }).args![1]).toBe(0n);
    expect(decodeFunctionData({ abi: hookAbi, data: place.data })).toMatchObject({
      functionName: "placeOrder",
      args: [expect.anything(), plan.tick, plan.zeroForOne, plan.liquidity],
    });
  });
});

it("an open order is cancelled and a filled one withdrawn, both to the trade wallet", () => {
  const key = v4PoolKey(chain, LOW, chain.collateral.address);
  const open = describeOrder(chain, { chainId: 10, id: 9n, key, tick: 60, zeroForOne: true, liquidity: e18("5"), isFilled: false })!;
  const decode = (order: typeof open) => decodeFunctionData({ abi: hookAbi, data: takeBackCalls(order, HIGH)[0].data });
  expect(decode(open)).toMatchObject({ functionName: "cancelOrder", args: [expect.anything(), 60, true, expect.stringMatching(/^0xf+$/i)] });
  expect(decode({ ...open, isFilled: true })).toMatchObject({ functionName: "withdraw", args: [9n, expect.stringMatching(/^0xf+$/i)] });
});

it("leaves out what it cannot describe or place", () => {
  const key = { ...v4PoolKey(chain, LOW, HIGH) };
  expect(describeOrder(chain, { chainId: 10, id: 1n, key, tick: 0, zeroForOne: true, liquidity: 1n, isFilled: false })).toBeUndefined();
  const pair = v4PoolKey(chain, LOW, chain.collateral.address);
  expect(planOrder({ side: "sell", key: pair, token: LOW, price: 0.5, shares: 0n })).toBeUndefined();
});

// The order the private chain copy filled (scratch run 2026-12-20): 10 sUSDS at tick -2460 or so gave 12.83 shares
it("matches what the hook itself paid out", () => {
  const { amount0, amount1 } = orderAmounts(-2520, 60, parseUnits("3780", 18));
  expect(num(amount1) / num(amount0)).toBeCloseTo(stepPrice(-2520, 60, true), 9);
});

describe("a price that moved", () => {
  it("is told when it went the way that makes an order dear, by more than 5%", () => {
    expect(movedFrom("buy", 0.788, [0.52, 0.497])).toBe(0.497);
    expect(movedFrom("buy", 0.52, [0.5, 0.51])).toBeUndefined();
    expect(movedFrom("buy", 0.3, [0.497])).toBeUndefined();
    expect(movedFrom("sell", 0.02, [0.45, 0.497])).toBe(0.497);
    expect(movedFrom("sell", 0.48, [0.5, 0.49])).toBeUndefined();
    expect(movedFrom("sell", 0.788, [0.497])).toBeUndefined();
    expect(movedFrom("buy", 0.788, undefined)).toBeUndefined();
  });
});
