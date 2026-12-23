import { describe, expect, it } from "vitest";
import { decodeFunctionData, parseAbi, parseUnits } from "viem";
import { getSellAllZcashQuotes, getSellFromBalanceZcashQuotes, type ZcashLegQuoter } from "@/lib/trade/planZcashQuotes";
import type { ZcashTableData } from "@/types";
import { quoteDetails, type Chain, type Market } from "./chain";
import { numberLimit } from "@/lib/trade/ownNumber";
import { CHAINS } from "./chains";
import { CONTESTS } from "./contests";
import { fitsNumber, goesAboveOne, swapLegs, transactionOf, type Leg, type PlannedMarket } from "./plan";

const tokens = [1, 2, 3].map((n) => `0x${String(n).repeat(40)}`) as Market["tokens"];
const market = { id: "0x0a", number: 1, project: "A", tokens } as unknown as Market;
const quoter = (async (...[amount, outcome, collateral, action]: Parameters<ZcashLegQuoter>) => {
  const sellAmount = String(parseUnits(amount, 18));
  const quote = { value: BigInt(sellAmount) / 2n, decimals: 18, sellAmount, swapType: action, sellToken: outcome.address, buyToken: collateral.address, fee: "100" };
  quoteDetails.set(quote as never, { priceBefore: 0.5, priceAfter: 0.5, gas: 100_000n });
  return quote;
}) as unknown as ZcashLegQuoter;
/** A market where both sides trade above the person's number and the pools take far more than is held. */
const rowWith = (yes: bigint, no: bigint) =>
  ({
    project: "A",
    marketId: "0x0a",
    hasPrediction: true,
    predictedProbability: 0.1,
    yesDifference: -0.2,
    noDifference: -0.2,
    volumeUntilYesPrice: 1e12,
    volumeUntilNoPrice: 1e12,
    yesBalance: yes,
    noBalance: no,
    wrappedTokens: tokens,
    collateralToken: `0x${"9".repeat(40)}`,
  }) as unknown as ZcashTableData;

/** From a hundredth of a token to a million of them, every digit filled. */
let seed = 42;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const randomBalance = () => {
  const digits = 17 + Math.floor(random() * 8);
  return BigInt(1 + Math.floor(random() * 9)) * 10n ** BigInt(digits - 1) + BigInt(Array.from({ length: digits - 1 }, () => Math.floor(random() * 10)).join(""));
};

describe("a sale of everything", () => {
  it("is exactly what is held, for 4000 random balances", async () => {
    for (let i = 0; i < 2000; i++) {
      const held = { YES: randomBalance(), NO: randomBalance() };
      const { quotes } = await getSellFromBalanceZcashQuotes({ quote: quoter, tableData: [rowWith(held.YES, held.NO)] });
      const left = { ...held };
      const legs = swapLegs(quotes, market, left, 50);
      expect(legs.map((leg) => leg.do === "swap" && [leg.side, leg.amountIn])).toEqual([["YES", String(held.YES)], ["NO", String(held.NO)]]);
      expect(left).toEqual({ YES: 0n, NO: 0n });
    }
  });

  it("is exact in the sell command too", async () => {
    for (let i = 0; i < 500; i++) {
      const held = { YES: randomBalance(), NO: randomBalance() };
      const { quotes } = await getSellAllZcashQuotes({ quote: quoter, tableData: [rowWith(held.YES, held.NO)] });
      expect(quotes.map((q) => q.sellAmount)).toEqual([String(held.YES), String(held.NO)]);
    }
  });

  it("is refused if it is one unit more than is held", () => {
    const held = 10n ** 18n;
    expect(() => swapLegs([{ swapType: "sell", sellToken: tokens[0], sellAmount: String(held + 1n), value: 1n } as never], market, { YES: held, NO: 0n }, 50)).toThrow(/more YES/);
  });
});

describe("a trade fits the person's number", () => {
  const E = 10n ** 18n;
  const leg = (action: "buy" | "sell", side: "YES" | "NO", amountIn: number, least: number) =>
    ({ do: "swap", action, side, fee: 100, amountIn: String(BigInt(amountIn * 1000) * (E / 1000n)), out: String(BigInt(Math.round(least * 1e6)) * (E / 10n ** 6n)), minOut: String(BigInt(Math.round(least * 1e6)) * (E / 10n ** 6n)) }) as Leg;
  it.each([
    ["sells No at its worth", leg("sell", "NO", 10, 9.5), true],
    ["sells No for a cent less", leg("sell", "NO", 10, 9.49), false],
    ["sells No at half its worth", leg("sell", "NO", 10, 4.9), false],
    ["sells Yes for more than its worth", leg("sell", "YES", 10, 0.8), true],
    ["sells Yes for less", leg("sell", "YES", 10, 0.4), false],
    ["buys Yes at its worth", leg("buy", "YES", 0.5, 10), true],
    ["buys Yes for a cent more", leg("buy", "YES", 0.51, 10), false],
    ["buys No for less than its worth", leg("buy", "NO", 5, 10), true],
    ["makes a full set", { do: "mint", amount: String(E) } as Leg, true],
  ])("%s", (_, trade, fits) => {
    if (trade.do === "swap" && trade.action === "buy" && fits) {
      // What counts is the least it may give, not what it gives today
      expect(fitsNumber([{ ...trade, minOut: String((BigInt(trade.minOut) * 95n) / 100n) }], 0.05)).toBe(trade.side === "NO");
    }
    // The person says 5%: a Yes is worth 0.05 to them and a No 0.95
    expect(fitsNumber([trade], 0.05)).toBe(fits);
    expect(fitsNumber([leg("sell", "NO", 1, 0.96), trade], 0.05)).toBe(fits);
  });
});

describe("the calls of a swap", () => {
  const [contest] = CONTESTS;
  const money = contest.collateral.address;
  const abi = parseAbi([
    "function batchExecute((address to, bytes data)[] calls)",
    "function approve(address spender, uint256 amount)",
    "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)",
  ]);
  // One token on each side of the collateral in the pool's order
  const [low, high] = ["0x1111111111111111111111111111111111111111", "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"] as const;
  const callsOf = (action: "buy" | "sell", side: "YES" | "NO", probability?: number) => {
    const leg: Leg = { do: "swap", action, side, amountIn: "1000", out: "900", minOut: "890", fee: 100, priceBefore: 0.5, priceAfter: 0.5 };
    const planned: PlannedMarket = { market: other, number: 1, project: "A", probability, tokens: [low, high, other], legs: [leg] };
    const { data } = transactionOf({ info: CHAINS[10] } as Chain, contest, other, { kind: "markets", title: "", need: "0", markets: [planned] });
    const [calls] = decodeFunctionData({ abi, data }).args as unknown as [{ to: string; data: `0x${string}` }[]];
    return calls.map((call) => ({ to: call.to.toLowerCase(), ...decodeFunctionData({ abi, data: call.data }) }));
  };
  const other = "0x2222222222222222222222222222222222222222";

  it.each([
    ["buy", "YES", 0.62],
    ["sell", "YES", 0.58],
    ["buy", "NO", 0.42],
    ["sell", "NO", 0.38],
  ] as const)("%s %s stops at the number, give or take 0.02, and leaves no approval", (action, side, price) => {
    const [first, swap, last, ...more] = callsOf(action, side, 0.6);
    expect(more).toEqual([]);
    const token = side === "YES" ? low : high;
    const paid = action === "buy" ? money : token;
    expect([first.to, last.to]).toEqual([paid, paid]);
    expect([first.args[1], last.args[1]]).toEqual([1000n, 0n]);
    expect(first.args[0]).toBe(last.args[0]);
    const { sqrtPriceLimitX96 } = (swap.args as unknown as [{ sqrtPriceLimitX96: bigint }])[0];
    const raw = (Number(sqrtPriceLimitX96) / 2 ** 96) ** 2;
    expect(side === "YES" ? raw : 1 / raw).toBeCloseTo(price, 9);
  });

  it("has no limit for someone who gets out without a number, and still leaves no approval", () => {
    const [, swap, last] = callsOf("sell", "YES");
    expect((swap.args as unknown as [{ sqrtPriceLimitX96: bigint }])[0].sqrtPriceLimitX96).toBe(0n);
    expect(last.args[1]).toBe(0n);
  });

  it("uses the website's own limit", () => {
    const [, swap] = callsOf("buy", "YES", 0.6);
    expect((swap.args as unknown as [{ sqrtPriceLimitX96: bigint }])[0].sqrtPriceLimitX96).toBe(numberLimit("buy", 0.6, true)!.sqrtPriceX96);
  });
});

it("explains a price above 1, before or after a trade, and no other", () => {
  const market = (priceBefore: number, priceAfter: number) => ({ legs: [{ do: "swap", priceBefore, priceAfter }] }) as unknown as PlannedMarket;
  expect(goesAboveOne([market(0.4, 0.99), market(0.2, 1)])).toBe(false);
  expect(goesAboveOne([market(0.4, 0.5), market(0.9, 1.0001)])).toBe(true);
  expect(goesAboveOne([market(1.0002, 0.9)])).toBe(true);
  expect(goesAboveOne([{ legs: [{ do: "mint" }] } as unknown as PlannedMarket])).toBe(false);
});
