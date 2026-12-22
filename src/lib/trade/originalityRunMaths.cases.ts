import { OutOfBoundsError } from "@/lib/trade/ownNumber";
import { ORIGINALITY_R3_V3_MARKETS } from "@/utils/originalityR3V3Markets";
import { TickMath } from "@uniswap/v3-sdk";
import { keccak256, parseUnits, stringToBytes, type Address } from "viem";

/**
 * The runs `originalityRunMaths.test.ts` puts through the Up/Down maths. They are made from a fixed
 * seed, and the functions are handed in, so the same cases also ran against the code before the move.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- called with two generations of the same functions */
export interface OriginalityRunMaths {
  toRows: (...args: any[]) => any[];
  getOriginalityMinMint: (rows: any[]) => number | undefined;
  getSellFromBalanceQuotes: (props: any) => Promise<any>;
  getSellAllQuotes: (props: any) => Promise<any>;
  getOriginalityQuotes: (props: any) => Promise<any>;
  /** The website's whole run; what it sends is collected by `sent`. */
  executeOriginalityStrategy: (props: any) => Promise<any>;
  sent: () => unknown[];
  setQuoter: (quoter: (...args: any[]) => Promise<any>) => void;
}

const CASES = 200;
const PARENT = "0x37ab5cbeee3a32289430e5d38b914ec7f580fd87";

const json = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? `${v}n` : v));

export async function runCases(maths: OriginalityRunMaths) {
  let seed = 20261221;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const token = (n: number) => keccak256(stringToBytes(`repo token ${n}`)).slice(0, 42) as Address;
  const counts: Record<string, number> = {};
  const count = (name: string) => (counts[name] = (counts[name] ?? 0) + 1);

  // Pays a price that moves with the size, and differs per token: enough to notice a swapped leg
  maths.setQuoter(async (_chain, _account, amount, outcome, collateral, action, ownPrice) => {
    // Some pools have moved past the number since they were read
    if (ownPrice !== undefined && parseInt(outcome.address.slice(8, 12), 16) % 29 === 0) throw new OutOfBoundsError();
    const amountIn = parseUnits(amount, 18);
    const price = BigInt(parseInt(outcome.address.slice(2, 8), 16) % 900) + 50n;
    const out = action === "buy" ? (amountIn * 1000n) / price : (amountIn * price) / 1000n;
    const value = (out * 10n ** 21n) / (10n ** 21n + amountIn);
    const [buyToken, sellToken] = action === "buy" ? [outcome.address, collateral.address] : [collateral.address, outcome.address];
    return { value, decimals: 18, buyToken, sellToken, sellAmount: amountIn.toString(), swapType: action, fee: 100, gasEstimate: 1n, sqrtPriceLimitX96: ownPrice === undefined ? undefined : BigInt(Math.round(ownPrice * 1e9)) };
  });

  const hashes: string[] = [];
  for (let n = 0; n < CASES; n++) {
    const size = 1 + Math.floor(random() * 14);
    // As in Round 3 every repository has a token of its own, or as in the older sets several share one
    const shared = random() < 0.25;
    const markets: any[] = [];
    const marketsData: any = {};
    const predictions: any = {};
    const balances: any = {};
    ORIGINALITY_R3_V3_MARKETS.slice(n % 50, (n % 50) + size).forEach(({ repo, address }, i) => {
      const base = n * 1000 + i * 4;
      const wrappedTokens = [0, 1, 2].map((o) => token(base + o));
      const collateralToken = shared ? token(n * 1000 + 900 + (i % 2)) : token(base + 3);
      markets.push({ id: address, wrappedTokens, collateralToken });
      const up = 0.03 + random() * 0.9;
      const sum = 0.97 + random() * 0.08;
      const pool = (outcome: Address, price: number) => {
        if (random() < 0.04) return { pool: null, price: null };
        const first = outcome.toLowerCase() < collateralToken;
        const tick = Math.floor(Math.log(first ? price : 1 / price) / Math.log(1.0001));
        const raw = BigInt(TickMath.getSqrtRatioAtTick(tick).toString());
        const price0 = Number((raw * raw * 10n ** 18n) / 2n ** 192n) / 1e18;
        const ticks = [-60000, tick - 900 - Math.floor(random() * 500), tick + 900 + Math.floor(random() * 500), 60000];
        const net = parseUnits((random() * 400).toFixed(6), 18);
        return {
          pool: {
            liquidity: parseUnits((50 + random() * 3000).toFixed(6), 18).toString(),
            tick: String(tick),
            token0: first ? outcome : collateralToken,
            token1: first ? collateralToken : outcome,
            ticks: ticks.map((tickIdx, k) => ({ tickIdx: String(tickIdx), liquidityNet: String(k % 2 ? -net : net) })),
            feeTier: "100",
            ...(random() < 0.03 ? { partial: true } : {}),
          },
          price: first ? price0 : 1 / price0,
        };
      };
      const a = pool(wrappedTokens[1], up);
      const b = pool(wrappedTokens[0], Math.max(0.01, sum - up));
      marketsData[repo] = { id: address, upPrice: a.price, upPool: a.pool, downPrice: b.price, downPool: b.pool };
      if (random() < 0.8) {
        const p = random();
        const originality = p < 0.05 ? 0 : p > 0.95 ? 1 : Math.round(random() * 1000) / 1000;
        predictions[repo] = { repo, originality };
      }
      wrappedTokens.forEach((t) => {
        if (random() < 0.35) balances[t] = parseUnits((random() * 40).toFixed(9), 18);
      });
    });

    const account = token(900000 + n);
    const rows = maths.toRows({ marketsData, markets }, predictions, random() < 0.1 ? undefined : balances);
    const amount = ["0", "0.5", "5", "50", "1000"][Math.floor(random() * 5)];
    const presale = await maths.getSellFromBalanceQuotes({ account, tableData: rows });
    const run = await maths.getOriginalityQuotes({ account, tableData: rows.map((row) => ({ ...row, amount })) });
    const sellAll = await maths.getSellAllQuotes({ account, tableData: rows });
    presale.quotes.forEach(() => count("sold from balance"));
    run.results.forEach((result: any) => count(result.quoteType));
    [...presale.failed, ...run.failed].forEach(() => count("held back"));
    sellAll.quotes.forEach(() => count("sell all"));

    const whole = await maths
      .executeOriginalityStrategy({
        amount,
        readRows: async () => rows,
        tradeExecutor: account,
        parentMarketId: PARENT,
        parentInvalidToken: token(1),
        onStateChange: () => {},
      })
      .then(
        ({ skippedMarkets, heldBackMarkets, salesOnly }) => ({ skippedMarkets, heldBackMarkets, salesOnly }),
        (error: Error) => ({ refused: error.message }),
      );
    count("refused" in whole ? "whole run refused" : "whole run");
    hashes.push(
      keccak256(stringToBytes(json({ rows, least: maths.getOriginalityMinMint(rows), presale, run, sellAll, whole, sent: maths.sent() }))).slice(0, 18),
    );
  }
  return { counts, hashes };
}
