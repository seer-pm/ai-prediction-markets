import { describe, expect, it } from "vitest";
import type { OriginalityTableData } from "@/types";
import { formatUnits, parseUnits, type Address } from "viem";
import { getOriginalityQuotes, type OutcomeQuoter } from "./planOriginalityQuotes";

/**
 * Somebody enters far more than the pools can take. There are two ways to buy: with the money, or by
 * making sets and selling the other side. They used to be compared by the whole amount, most of which
 * neither can use, so the second won even with nothing to sell, and the run found no trade.
 */
const [DOWN, UP, INVALID] = [1, 2, 3].map((n) => `0x${String(n).repeat(40)}` as Address);
const row = (over: Partial<OriginalityTableData>) =>
  ({
    repo: "org/repo",
    marketId: "0x0a",
    hasPrediction: true,
    predictedOriginality: 0.5,
    upPrice: 0.4,
    downPrice: 0.6,
    upDifference: 0.1,
    downDifference: -0.1,
    volumeUntilUpPrice: 50,
    volumeUntilDownPrice: 60,
    volumeUntilUpEqual: 0,
    volumeUntilDownEqual: 0,
    upBalance: 0n,
    downBalance: 0n,
    wrappedTokens: [DOWN, UP, INVALID],
    collateralToken: `0x${"9".repeat(40)}`,
    amount: "1",
    ...over,
  }) as OriginalityTableData;

/** Pools that keep their price: what matters here is which trades are chosen. */
const quoterFor =
  (table: OriginalityTableData): OutcomeQuoter =>
  async (amount, outcome, money, action) => {
    const price = outcome.address === UP ? table.upPrice! : table.downPrice!;
    const value = parseUnits((action === "buy" ? Number(amount) / price : Number(amount) * price).toFixed(18), 18);
    const [sellToken, buyToken] = action === "buy" ? [money.address, outcome.address] : [outcome.address, money.address];
    return { value, decimals: 18, sellAmount: String(parseUnits(amount, 18)), sellToken, buyToken, swapType: action, fee: 100 } as never;
  };

const trades = async (over: Partial<OriginalityTableData>) => {
  const table = row(over);
  const { results, failed } = await getOriginalityQuotes({ quote: quoterFor(table), tableData: [table] });
  expect(failed).toEqual([]);
  return results.flatMap(({ quotes }) =>
    quotes.map((q) => `${q.swapType} ${(q.swapType === "buy" ? q.buyToken : q.sellToken) === UP ? "UP" : "DOWN"} ${Number(formatUnits(BigInt(q.sellAmount), 18))}`),
  );
};
const LARGE = ["60", "200", "1000", "1000000"];

describe("far more money than the pools can take", () => {
  it.each(LARGE)("%s: buys the cheap side where the other one has next to nothing to sell", async (amount) => {
    expect(await trades({ amount, volumeUntilDownPrice: 0 })).toEqual(["buy UP 50"]);
    expect(await trades({ amount, volumeUntilDownPrice: 0.004 })).toEqual(["buy UP 50"]);
    expect(await trades({ amount, volumeUntilDownPrice: 0.05 })).toEqual(["buy UP 50"]);
    // The same the other way round
    const down = { upPrice: 0.6, downPrice: 0.4, upDifference: -0.1, downDifference: 0.1, volumeUntilUpPrice: 0, volumeUntilDownPrice: 50 };
    expect(await trades({ amount, ...down })).toEqual(["buy DOWN 50"]);
  });

  it("chooses the same trades as with just what the pools can take", async () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const seen = new Set<string>();
    for (let n = 0; n < 500; n++) {
      const [up, sum, number] = [0.05 + random() * 0.85, 0.9 + random() * 0.2, 0.02 + random() * 0.96];
      const downPrice = Math.max(0.02, sum - up);
      const volume = () => (random() < 0.2 ? 0 : 10 ** (random() * 5 - 3));
      const [volumeUntilUpPrice, volumeUntilDownPrice] = [volume(), volume()];
      const over = { upPrice: up, downPrice, predictedOriginality: number, upDifference: number - up, downDifference: 1 - number - downPrice, volumeUntilUpPrice, volumeUntilDownPrice };
      const largest = Math.max(volumeUntilUpPrice, volumeUntilDownPrice, 0.01);
      const enough = await trades({ ...over, amount: String(over.upDifference > 0 && over.downDifference > 0 ? 2 * largest : largest) });
      for (const amount of LARGE.slice(1).map((times) => String(largest * Number(times)))) expect(await trades({ ...over, amount })).toEqual(enough);
      seen.add(enough.map((trade) => trade.split(" ")[0]).join());
    }
    expect([...seen].sort()).toEqual(expect.arrayContaining(["", "buy", "buy,buy", "sell,buy", "sell,sell"]));
  });
});
