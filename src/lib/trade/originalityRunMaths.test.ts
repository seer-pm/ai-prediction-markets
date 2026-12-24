import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ batches: [] as unknown[] }));
vi.mock("./getQuoteFast", () => ({ getUniswapQuoteFast: vi.fn() }));
vi.mock("@/lib/toastify", () => ({
  toastifyBatchTxSessionKey: async (_: unknown, input: { calls: unknown[] }[]) => {
    seen.batches.push(input);
    return { status: true, executedCalls: input.flatMap(({ calls }) => calls).length, prunedCalls: 0, notSold: [], completedBatches: input.length };
  },
  toastSuccess: () => {},
}));
vi.mock("@/lib/on-chain/sessionKey", () => ({ withdrawFundSessionKey: async () => {}, withRunLock: (run: unknown) => run }));
vi.mock("@/config/queryClient", () => ({ queryClient: {}, TRADE_RUN_MUTATION_KEY: [] }));
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@/hooks/useTokensBalances", () => ({}));

import { executeOriginalityStrategy } from "@/hooks/useExecuteOriginalityStrategy";
import { toRows } from "@/hooks/useProcessOriginalityPredictions";
import { describeError } from "@/utils/errors";
import { getOriginalityQuotes, getSellAllQuotes, getSellFromBalanceQuotes } from "./getQuote";
import { getUniswapQuoteFast } from "./getQuoteFast";
import { getOriginalityMinMint } from "./originalityRows";
import { runCases } from "./originalityRunMaths.cases";

/**
 * The maths of an Up/Down run was moved out of the hooks so the command-line script can import it.
 * `originalityRunMaths.golden.json` is what the code gives on main, where nothing was moved (c8e784c),
 * for the same 200 made-up runs, down to every call sent. One changed digit anywhere changes a hash.
 * Since then 8 of them changed on purpose, all with more money than the pools can take: 9
 * repositories are bought with the money there instead of by making sets (`originalityFarTooMuch.test.ts`).
 * The runs that find nothing to trade changed once more, by the words of that message alone.
 */
describe("the Up/Down run maths moved out of the hooks", () => {
  it("gives what it gave before the move, for every case", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const refused: Error[] = [];
    const result = await runCases({
      toRows,
      getOriginalityMinMint,
      getSellFromBalanceQuotes,
      getSellAllQuotes,
      getOriginalityQuotes,
      executeOriginalityStrategy: (props: Parameters<typeof executeOriginalityStrategy>[0]) =>
        executeOriginalityStrategy(props).catch((error) => {
          refused.push(error);
          throw error;
        }),
      sent: () => seen.batches.splice(0),
      setQuoter: (quoter) => vi.mocked(getUniswapQuoteFast).mockImplementation(quoter as never),
    });
    const golden = JSON.parse(readFileSync(path.resolve(__dirname, "originalityRunMaths.golden.json"), "utf8")) as typeof result;
    expect(result.counts).toEqual(golden.counts);
    expect(result.hashes).toEqual(golden.hashes);
    // Shown whole: of a plain Error this long, people would read "The transaction could not be completed."
    const noTrade = refused.filter((error) => error.message.includes("produced a trade")).map(describeError);
    expect(noTrade.length).toBeGreaterThan(0);
    for (const { headline, recovery } of noTrade) {
      expect(headline).toBe("None of your predictions produced a trade.");
      expect(recovery).toMatch(/^If you entered an amount, it may be too small/);
    }
  });
});
