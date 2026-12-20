import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("./getQuote", () => ({ getUniswapQuote: vi.fn() }));
vi.mock("@/lib/toastify", () => ({}));
vi.mock("@/lib/on-chain/sessionKey", () => ({}));
vi.mock("@/config/queryClient", () => ({ queryClient: {} }));
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@/hooks/useTokensBalances", () => ({}));

import { getUniswapQuote } from "./getQuote";
import { getSellAllZcashQuotes, getSellFromBalanceZcashQuotes, getZcashQuotes } from "./getZcashQuote";
import { settleZcashPresale, zcashRows } from "./zcashRows";
import { generateSalt, predictFactoryAddress } from "@/lib/on-chain/tradeWalletAddress";
import { mergeFromRouter, redeemFromRouter, splitFromRouter } from "@/hooks/useExecuteL2Strategy";
import { getQuoteTradeCalls } from "@/utils/trade";
import { runCases } from "./sharedRunMaths.cases";

/**
 * The maths of a Zcash run was moved out of the hooks so the command-line script can import it.
 * `sharedRunMaths.golden.json` is what the code gives on main, where nothing was moved (5402d81), for
 * the same 240 made-up runs: prices on both sides of the number, held tokens, missing pools, markets
 * held back, whole sets, amounts from nothing to large. One changed digit anywhere changes a hash.
 */
describe("the run maths moved out of the hooks", () => {
  it("gives what it gave before the move, for every case", async () => {
    const golden = JSON.parse(
      readFileSync(path.resolve(__dirname, "sharedRunMaths.golden.json"), "utf8"),
    ) as { counts: Record<string, number>; hashes: string[] };
    const result = await runCases({
      zcashRows,
      settleZcashPresale,
      getSellFromBalanceZcashQuotes,
      getSellAllZcashQuotes,
      getZcashQuotes,
      getQuoteTradeCalls,
      splitFromRouter,
      mergeFromRouter,
      redeemFromRouter,
      generateSalt,
      predictFactoryAddress,
      setQuoter: (quoter) => vi.mocked(getUniswapQuote).mockImplementation(quoter as never),
    });
    expect(result.counts).toEqual(golden.counts);
    expect(result.hashes).toEqual(golden.hashes);
  });
});
