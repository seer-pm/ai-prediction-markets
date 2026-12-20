import { OutOfBoundsError } from "@/lib/trade/ownNumber";
import { allocateZcashBudget } from "@/utils/zcashBudget";
import { ZCASH_Q4_MARKETS } from "@/utils/zcashQ4Markets";
import { TickMath } from "@uniswap/v3-sdk";
import { keccak256, parseUnits, stringToBytes, type Address } from "viem";

/**
 * The runs `sharedRunMaths.test.ts` puts through the shared maths. They are made from a fixed seed,
 * and the functions are handed in, so the same cases also ran against the code before the move.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- called with two generations of the same functions */
export interface RunMaths {
  zcashRows: (...args: any[]) => any[];
  settleZcashPresale: (...args: any[]) => { settledTableData: any[]; proceedsByMarket: any };
  getSellFromBalanceZcashQuotes: (props: any) => Promise<any>;
  getSellAllZcashQuotes: (props: any) => Promise<any>;
  getZcashQuotes: (props: any) => Promise<any>;
  getQuoteTradeCalls: (...args: any[]) => any[];
  splitFromRouter: (...args: any[]) => any[];
  mergeFromRouter: (...args: any[]) => any[];
  redeemFromRouter: (...args: any[]) => any[];
  generateSalt: (owner: Address) => `0x${string}`;
  predictFactoryAddress: (props: any) => Address;
  setQuoter: (quoter: (...args: any[]) => Promise<any>) => void;
}

const CASES = 240;
const ROUTER = "0x179d8F8c811B8C759c33809dbc6c5ceDc62D05DD";
const COLLATERAL = "0xb5b2dc7fd34c249f4be7fb1fcea07950784229e0";

const json = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? `${v}n` : v));

export async function runCases(maths: RunMaths) {
  let seed = 20261220;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const token = (n: number) => keccak256(stringToBytes(`token ${n}`)).slice(0, 42) as Address;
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
    const size = 1 + Math.floor(random() * 12);
    const ballot = ZCASH_Q4_MARKETS.slice(0, size);
    const markets: any[] = [];
    const marketsData: any = {};
    const predictions: any = {};
    const balances: any = {};
    const sum = 0.97 + random() * 0.08;
    ballot.forEach((market, i) => {
      const wrappedTokens = [0, 1, 2].map((o) => token(n * 1000 + i * 3 + o));
      markets.push({ id: market.address, wrappedTokens, collateralToken: COLLATERAL });
      const yes = 0.03 + random() * 0.9;
      const pool = (outcome: Address, price: number) => {
        if (random() < 0.04) return { pool: null, price: null };
        const first = outcome.toLowerCase() < COLLATERAL;
        const tick = Math.floor(Math.log(first ? price : 1 / price) / Math.log(1.0001));
        const raw = BigInt(TickMath.getSqrtRatioAtTick(tick).toString());
        const square = raw * raw * 10n ** 18n;
        const price0 = Number(square / 2n ** 192n) / 1e18;
        const ticks = [-60000, tick - 900 - Math.floor(random() * 500), tick + 900 + Math.floor(random() * 500), 60000];
        const net = parseUnits((random() * 400).toFixed(6), 18);
        return {
          pool: {
            liquidity: parseUnits((50 + random() * 3000).toFixed(6), 18).toString(),
            tick: String(tick),
            token0: first ? outcome : COLLATERAL,
            token1: first ? COLLATERAL : outcome,
            ticks: ticks.map((tickIdx, k) => ({ tickIdx: String(tickIdx), liquidityNet: String(k % 2 ? -net : net) })),
            feeTier: random() < 0.5 ? "100" : "10000",
            ...(random() < 0.03 ? { partial: true } : {}),
          },
          price: first ? price0 : 1 / price0,
        };
      };
      const a = pool(wrappedTokens[0], yes);
      const b = pool(wrappedTokens[1], Math.max(0.01, sum - yes));
      marketsData[market.title] = { id: market.address, yesPrice: a.price, yesPool: a.pool, noPrice: b.price, noPool: b.pool };
      if (random() < 0.8) {
        const p = random();
        const probability = p < 0.05 ? 0 : p > 0.95 ? 1 : Math.round(random() * 1000) / 1000;
        predictions[market.title.toLowerCase()] = { project: market.title, probability };
      }
      wrappedTokens.forEach((t) => {
        if (random() < 0.35) balances[t] = parseUnits((random() * 40).toFixed(9), 18);
      });
    });

    const account = token(900000 + n);
    const rows = maths.zcashRows({ marketsData, markets }, predictions, random() < 0.1 ? undefined : balances, "zcash-q4");
    const presale = await maths.getSellFromBalanceZcashQuotes({ account, tableData: rows });
    const { settledTableData, proceedsByMarket } = maths.settleZcashPresale(rows, presale.quotes, presale.failed);
    const amount = ["", "0", "0.5", "5", "50", "1000"][Math.floor(random() * 6)];
    const run = await maths.getZcashQuotes({
      account,
      tableData: allocateZcashBudget({ tableData: settledTableData, amount, proceedsByMarket }),
    });
    const sellAll = await maths.getSellAllZcashQuotes({ account, tableData: rows });
    presale.quotes.forEach(() => count("sold from balance"));
    run.results.forEach((result: any) => count(result.quoteType));
    [...presale.failed, ...run.failed].forEach(() => count("held back"));
    sellAll.quotes.forEach(() => count("sell all"));

    const [first] = markets;
    const amounts = [1n, 2n, 3n].map((k) => k * 10n ** 17n + BigInt(n));
    const calls = [
      maths.splitFromRouter(ROUTER, amounts[0], first.id, COLLATERAL),
      maths.splitFromRouter(ROUTER, amounts[1], first.id, first.wrappedTokens[0]),
      maths.mergeFromRouter(ROUTER, amounts[1], first.id, first.wrappedTokens),
      maths.redeemFromRouter(ROUTER, COLLATERAL, first.id, first.wrappedTokens, [0n, 1n, 2n], amounts),
      maths.getQuoteTradeCalls(account, run.results.flatMap((result: any) => result.quotes)),
    ];
    const salt = maths.generateSalt(account);
    const wallet = maths.predictFactoryAddress({ factoryAddress: ROUTER, salt, deploymentData: "0x60806040" });
    hashes.push(
      keccak256(stringToBytes(json({ rows, presale, settledTableData, proceedsByMarket, run, sellAll, calls, salt, wallet }))).slice(0, 18),
    );
  }
  return { counts, hashes };
}
