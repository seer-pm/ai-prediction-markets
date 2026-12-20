import { describe, expect, it } from "vitest";
import { parseUnits } from "viem";
import { getSellAllZcashQuotes, getSellFromBalanceZcashQuotes, type ZcashLegQuoter } from "@/lib/trade/planZcashQuotes";
import type { ZcashTableData } from "@/types";
import type { Market } from "./chain";
import { exactSale, swapLegs } from "./plan";

const tokens = [1, 2, 3].map((n) => `0x${String(n).repeat(40)}`) as Market["tokens"];
const market = { id: "0x0a", number: 1, project: "A", tokens } as unknown as Market;
const quoter = (async (...[amount, outcome, collateral, action]: Parameters<ZcashLegQuoter>) => {
  const sellAmount = String(parseUnits(amount, 18));
  return { value: BigInt(sellAmount) / 2n, decimals: 18, sellAmount, swapType: action, sellToken: outcome.address, buyToken: collateral.address, fee: "100" };
}) as unknown as ZcashLegQuoter;
/** A market where both sides trade above the person's number and the pools take far more than is held. */
const rowWith = (yes: bigint, no: bigint) =>
  ({
    project: "A",
    marketId: "0x0a",
    hasPrediction: true,
    yesDifference: -0.2,
    noDifference: -0.2,
    volumeUntilYesPrice: 1e12,
    volumeUntilNoPrice: 1e12,
    yesBalance: yes,
    noBalance: no,
    wrappedTokens: tokens,
    collateralToken: `0x${"9".repeat(40)}`,
  }) as unknown as ZcashTableData;

/** From a hundredth of a token to a hundred million of them, every digit filled. */
let seed = 42;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const randomBalance = () => {
  const digits = 17 + Math.floor(random() * 10);
  return BigInt(1 + Math.floor(random() * 9)) * 10n ** BigInt(digits - 1) + BigInt(Array.from({ length: digits - 1 }, () => Math.floor(random() * 10)).join(""));
};

describe("a sale of everything", () => {
  it("is exactly what is held, for 4000 random balances", async () => {
    let above = 0;
    for (let i = 0; i < 2000; i++) {
      const held = { YES: randomBalance(), NO: randomBalance() };
      const { quotes } = await getSellFromBalanceZcashQuotes({ quote: quoter, tableData: [rowWith(held.YES, held.NO)] });
      above += quotes.filter((q, side) => BigInt(q.sellAmount) > [held.YES, held.NO][side]).length;
      const left = { ...held };
      const legs = swapLegs(quotes, market, left, 50);
      expect(legs.map((leg) => leg.do === "swap" && [leg.side, leg.amountIn])).toEqual([["YES", String(held.YES)], ["NO", String(held.NO)]]);
      expect(left).toEqual({ YES: 0n, NO: 0n });
    }
    // The website's own size is too large this often, so the correction above is really needed
    expect(above).toBeGreaterThan(1000);
  });

  it("is exact in the sell command too", async () => {
    for (let i = 0; i < 500; i++) {
      const held = { YES: randomBalance(), NO: randomBalance() };
      const { quotes } = await getSellAllZcashQuotes({ quote: quoter, tableData: [rowWith(held.YES, held.NO)] });
      expect(quotes.map((q) => q.sellAmount)).toEqual([String(held.YES), String(held.NO)]);
    }
  });

  it("leaves a sale of a part alone, and still refuses one of more than is held", () => {
    const held = 10n ** 18n;
    expect(exactSale(held / 2n, held)).toBe(held / 2n);
    expect(exactSale(held - 10n ** 9n, held)).toBe(held - 10n ** 9n);
    expect(() => swapLegs([{ swapType: "sell", sellToken: tokens[0], sellAmount: String(held + 10n ** 9n), value: 1n } as never], market, { YES: held, NO: 0n }, 50)).toThrow(/more YES/);
  });
});
