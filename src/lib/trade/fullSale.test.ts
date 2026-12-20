import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseUnits, type Address } from "viem";
import type {
  OriginalityTableData,
  TableData,
  UniswapQuoteTradeResult,
  ZcashNu7TableData,
  ZcashTableData,
} from "@/types";

const quote = vi.fn();
vi.mock("./getQuoteFast", () => ({ getUniswapQuoteFast: (...args: unknown[]) => quote(...args) }));
vi.mock("@/hooks/useTokensBalances", () => ({ fetchTokensBalances: vi.fn() }));

import {
  getL1SellQuotes,
  getL2MarketSellQuotes,
  getOctantSellQuotes,
  getOriginalityQuotes,
  getSellAllQuotes,
  getSellFromBalanceQuotes,
} from "./getQuote";
import { getZcashNu7MarketQuotes } from "./getZcashNu7Quote";
import { getSellAllZcashQuotes, getSellFromBalanceZcashQuotes, getZcashQuotes } from "./getZcashQuote";

/**
 * Runs the sizing of every contest over many random balances and plays what it plans on an exact
 * ledger, as the trade wallet would. A run rounds in plain numbers, a wallet does not: a sale of one
 * unit more than it holds is refused whole, and the position stays unsold.
 */

const ROUNDS = 400;
const ACCOUNT: Address = "0x00000000000000000000000000000000000000aa";
const CASH: Address = "0x00000000000000000000000000000000000000cc";
const A: Address = "0x00000000000000000000000000000000000000a1";
const B: Address = "0x00000000000000000000000000000000000000b1";
const C: Address = "0x00000000000000000000000000000000000000c1";
const PRICE: Record<string, bigint> = { [A]: 55n, [B]: 48n, [C]: 20n };
const FAR = 1e9; // a price no balance here can reach: everything held is to be sold

/** The same numbers on every run, so a failure can be looked at again. */
let seed = 1;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
/** Any size from a few hundredths to thousands, down to the last of the 18 decimals. */
const balance = () => {
  const size = 10 ** (random() * 5 - 1.3);
  return BigInt(Math.floor(size * 1e6)) * 10n ** 12n + BigInt(Math.floor(random() * 1e12));
};
const asText = (value: bigint) => `${value / 10n ** 18n}.${(value % 10n ** 18n).toString().padStart(18, "0")}`;

const sizes = (amount: string) => parseUnits(amount, 18);

beforeEach(() => {
  seed = 20261220;
  quote.mockReset();
  quote.mockImplementation(async (...args: unknown[]) => {
    const [amount, outcome, , action] = args.slice(2) as [string, { address: Address }, unknown, "buy" | "sell"];
    const sellAmount = sizes(amount);
    const price = PRICE[outcome.address];
    return {
      value: action === "sell" ? (sellAmount * price) / 101n : (sellAmount * 99n) / price,
      decimals: 18,
      buyToken: action === "sell" ? CASH : outcome.address,
      sellToken: action === "sell" ? outcome.address : CASH,
      sellAmount: sellAmount.toString(),
      swapType: action,
      fee: 100,
      gasEstimate: 0n,
    };
  });
});

/** Mints, then swaps in order. Returns every step the wallet could not pay for. */
const play = (
  held: Record<string, bigint>,
  mint: { amount: string; tokens: Address[] } | undefined,
  quotes: UniswapQuoteTradeResult[],
) => {
  const wallet = { ...held };
  const refused: string[] = [];
  const pay = (token: string, amount: bigint, what: string) => {
    if (amount > (wallet[token] ?? 0n)) refused.push(`${what}: ${amount} of ${wallet[token] ?? 0n}`);
    else wallet[token] -= amount;
  };
  if (mint) {
    const amount = sizes(mint.amount);
    pay(CASH, amount, "mint");
    for (const token of mint.tokens) wallet[token] = (wallet[token] ?? 0n) + amount;
  }
  for (const { sellToken, buyToken, sellAmount, value, swapType } of quotes) {
    pay(sellToken, BigInt(sellAmount), swapType);
    wallet[buyToken] = (wallet[buyToken] ?? 0n) + value;
  }
  return { refused, wallet };
};

const zcashRow = (over: Partial<ZcashTableData>): ZcashTableData => ({
  project: "Proposal",
  applicant: "",
  requestedUsd: 0,
  tier: "",
  yesPrice: 0.55,
  noPrice: 0.48,
  predictedProbability: 0.3,
  yesDifference: -0.25,
  noDifference: 0.22,
  marketId: "0x1",
  hasPrediction: true,
  volumeUntilYesPrice: FAR,
  volumeUntilNoPrice: FAR,
  volumeUntilYesEqual: 0,
  volumeUntilNoEqual: 0,
  wrappedTokens: [A, B, C],
  collateralToken: CASH,
  ...over,
});

const originalityRow = (over: Partial<OriginalityTableData>): OriginalityTableData => ({
  repo: "org/repo",
  upPrice: 0.48,
  downPrice: 0.55,
  predictedOriginality: 0.7,
  upDifference: 0.22,
  downDifference: -0.25,
  marketId: "0x1",
  hasPrediction: true,
  volumeUntilUpPrice: 1e9,
  volumeUntilDownPrice: 1e9,
  volumeUntilUpEqual: 0,
  volumeUntilDownEqual: 0,
  wrappedTokens: [A, B], // [DOWN, UP]
  collateralToken: CASH,
  ...over,
});

const nu7Row = (held: bigint, amount: bigint, volume: number): ZcashNu7TableData => ({
  marketId: "0x1",
  question: 1,
  shortName: "",
  marketName: "",
  collateralToken: CASH,
  wrappedTokens: [A, B, C],
  marketStatus: "open" as never,
  amount: asText(amount),
  outcomes: [
    { token: A, price: 0.55, target: 0.2, difference: -0.35, volumeUntilPrice: volume, balance: held },
    { token: B, price: 0.48, target: 0.8, difference: 0.32, volumeUntilPrice: FAR, balance: 0n },
  ].map((leg, outcomeIndex) => ({ ...leg, outcomeIndex, outcomeNumber: outcomeIndex + 1, outcome: "", hasPrediction: true })),
});

/** Every round's complaint, so a failure says how often and by how much. */
const rounds = async (one: () => Promise<string[]>) => {
  const failures: string[] = [];
  for (let i = 0; i < ROUNDS; i++) failures.push(...(await one()));
  return failures;
};
const exactly = (sold: string | undefined, held: bigint) =>
  sold !== undefined && BigInt(sold) === held ? [] : [`sold ${sold} of ${held}`];

describe("a run that sells a whole position sells exactly what is held", () => {
  it("Zcash Grants: sale from balance", async () => {
    expect(
      await rounds(async () => {
        const held = balance();
        const { quotes } = await getSellFromBalanceZcashQuotes({ account: ACCOUNT, tableData: [zcashRow({ yesBalance: held })] });
        return exactly(quotes[0]?.sellAmount, held);
      }),
    ).toEqual([]);
  });

  it("Originality: sale from balance", async () => {
    expect(
      await rounds(async () => {
        const held = balance();
        const { quotes } = await getSellFromBalanceQuotes({ account: ACCOUNT, tableData: [originalityRow({ downBalance: held })] });
        return exactly(quotes[0]?.sellAmount, held);
      }),
    ).toEqual([]);
  });

  it("Sell all: Zcash Grants and Originality", async () => {
    expect(
      await rounds(async () => {
        const held = balance();
        const zcash = await getSellAllZcashQuotes({ account: ACCOUNT, tableData: [zcashRow({ yesBalance: held })] });
        const originality = await getSellAllQuotes({ account: ACCOUNT, tableData: [originalityRow({ downBalance: held })] });
        return [...exactly(zcash.quotes[0]?.sellAmount, held), ...exactly(originality.quotes[0]?.sellAmount, held)];
      }),
    ).toEqual([]);
  });

  const row = (held: bigint): TableData => ({
    repo: "org/repo",
    parent: null,
    currentPrice: 0.55,
    predictedWeight: 0.2,
    difference: -0.35,
    outcomeId: A,
    hasPrediction: true,
    volumeUntilPrice: FAR,
    balance: held,
    isOther: false,
  });
  it.each([
    ["L1 and Round 1", getL1SellQuotes],
    ["Octant", getOctantSellQuotes],
    ["L2", (props: { account: Address; amount: string; tableData: TableData[] }) =>
      getL2MarketSellQuotes({ ...props, tableData: props.tableData.map((one) => ({ ...one, marketId: "0x1" })), marketId: "0x1" } as never)],
  ])("%s: what is held and what the run mints", async (_name, getQuotes) => {
    expect(
      await rounds(async () => {
        const [held, minted] = [balance(), balance()];
        quote.mockClear();
        await getQuotes({ account: ACCOUNT, amount: asText(minted), tableData: [row(held)] });
        const sold = await quote.mock.results[0].value;
        return exactly(sold.sellAmount, held + minted);
      }),
    ).toEqual([]);
  });
});

describe("no step of a run asks for more than the wallet has at that moment", () => {
  /** A distance to the target that now and then is just what there is to sell. */
  const distance = (held: bigint) => (random() < 0.5 ? FAR : (Number(held) / 1e18) * (0.5 + random()));

  it.each([
    ["one side up, one down", {}, false],
    ["both sides above the number", { yesDifference: -0.02, noDifference: -0.01 }, false],
    ["both sides below the number", { yesDifference: 0.02, noDifference: 0.01 }, false],
    ["both sides together above 1", {}, true],
  ])("Zcash Grants: %s", async (_name, over, arb) => {
    expect(
      await rounds(async () => {
        const [yes, no, cash] = [balance(), balance(), balance()];
        const [toYes, toNo] = [distance(yes), distance(no)];
        const data = zcashRow({
          ...over,
          ...(arb ? { volumeUntilYesEqual: toYes, volumeUntilNoEqual: toNo } : { volumeUntilYesPrice: toYes, volumeUntilNoPrice: toNo }),
          yesBalance: yes,
          noBalance: no,
          amount: asText(cash),
        });
        const { results } = await getZcashQuotes({ account: ACCOUNT, tableData: [data] });
        const [result] = results;
        if (!result) return [];
        return play(
          { [A]: yes, [B]: no, [CASH]: cash },
          result.mintAmount ? { amount: result.mintAmount, tokens: [A, B] } : undefined,
          result.quotes,
        ).refused;
      }),
    ).toEqual([]);
  });

  it("Zcash NU7", async () => {
    expect(
      await rounds(async () => {
        const [held, cash] = [balance(), balance()];
        const result = await getZcashNu7MarketQuotes({ account: ACCOUNT, row: nu7Row(held, cash, distance(held)) });
        if (!result) return [];
        return play({ [A]: held, [CASH]: cash }, { amount: result.mintAmount!, tokens: [A, B] }, result.quotes).refused;
      }),
    ).toEqual([]);
  });

  it.each([
    ["one side up, one down", {}, false],
    ["both sides above the number", { upDifference: -0.02, downDifference: -0.01 }, false],
    ["both sides below the number", { upDifference: 0.02, downDifference: 0.01 }, false],
    ["both sides together above 1", {}, true],
  ])("Originality: %s", async (_name, over, arb) => {
    expect(
      await rounds(async () => {
        const [down, up, cash] = [balance(), balance(), balance()];
        const [toDown, toUp] = [distance(down), distance(up)];
        const data = originalityRow({
          ...over,
          ...(arb ? { volumeUntilDownEqual: toDown, volumeUntilUpEqual: toUp } : { volumeUntilDownPrice: toDown, volumeUntilUpPrice: toUp }),
          downBalance: down,
          upBalance: up,
          amount: asText(cash),
        });
        const { results } = await getOriginalityQuotes({ account: ACCOUNT, tableData: [data] });
        const [result] = results;
        if (!result) return [];
        const mint = result.quoteType === "arb-sell" ? result.mintAmount! : ["complex", "dual-sell"].includes(result.quoteType) ? data.amount! : "0";
        return play({ [A]: down, [B]: up, [CASH]: cash }, { amount: mint, tokens: [A, B] }, result.quotes).refused;
      }),
    ).toEqual([]);
  });
});
