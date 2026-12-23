import { beforeEach, expect, it, vi } from "vitest";

// A run that minted and whose sells were sent without word of what became of them. Only the sending is played.
const outside = vi.hoisted(() => ({ send: vi.fn(), sweep: vi.fn() }));
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@/lib/toastify", () => ({
  toastifyBatchTxSessionKey: (_: unknown, batches: unknown) => outside.send(batches),
  toastSuccess: vi.fn(),
  waitForSentBlock: async () => {},
  UNWIND_MIN_PERMISSION_SECONDS: 300,
}));
vi.mock("@/lib/on-chain/sessionKey", () => ({ withdrawFundSessionKey: outside.sweep, withRunLock: (f: unknown) => f }));
vi.mock("./useTokensBalances", () => {
  const five = async (_: unknown, tokens: unknown[]) => tokens.map(() => 5n);
  return { fetchTokensBalances: five, fetchTokensBalancesOrThrow: five };
});

import { describeError, unconfirmedBatch } from "@/utils/errors";
import { executeL2StrategyContract } from "./useExecuteL2Strategy";
import { executeTradeStrategyContract as executeOctant } from "./useExecuteOctantTradeStrategy";
import { executeTradeStrategyContract as executeL1 } from "./useExecuteTradeStrategy";

const quotes = { quotes: [], mergeAmount: 0n };
const token = "0x00000000000000000000000000000000000000c1";
const row = { hasPrediction: true, difference: 1, marketId: token, collateralToken: token, outcomeId: token, wrappedTokens: [token] };
const common = { tradeExecutor: token, amount: "10", onStateChange: vi.fn() };
// One quote is enough to start; it sells nothing itself
const quoted = { ...quotes, quotes: [{ swapType: "none" }] };
const runs = {
  "Round 2 L1": () => executeL1({ ...common, getQuotesResult: quoted, tableData: [row] } as never),
  "Round 2 L2": () => executeL2StrategyContract({ ...common, getQuotesResults: [quoted], tableData: [row] } as never),
  Octant: () => executeOctant({ ...common, getQuotesResult: quoted, tableData: [row] } as never),
};

beforeEach(() => {
  outside.send.mockReset().mockResolvedValueOnce({ status: true, executedCalls: 1, prunedCalls: 0 });
  outside.sweep.mockReset();
});

it.each(Object.entries(runs))("%s sends nothing more once the sells may be on their way", async (_, run) => {
  const open = unconfirmedBatch("0xopen");
  outside.send.mockResolvedValue({ status: false, error: open, completedBatches: 0 });
  await expect(run()).rejects.toBe(open);
  expect(outside.send).toHaveBeenCalledTimes(2);
  expect(outside.sweep).not.toHaveBeenCalled();
});

it.each(Object.entries(runs))("%s still merges the mint back when the sells failed for good", async (_, run) => {
  outside.send
    .mockResolvedValueOnce({ status: false, error: new Error("refused"), completedBatches: 0 })
    .mockResolvedValue({ status: true, executedCalls: 1, prunedCalls: 0 });
  await expect(run()).rejects.toThrow(/merged back/);
  expect(outside.send).toHaveBeenCalledTimes(3);
});

it.each(Object.entries(runs))("%s shows where the money is, also after a long reason", async (_, run) => {
  outside.send
    .mockResolvedValueOnce({ status: false, error: new Error("refused ".repeat(30)), completedBatches: 0 })
    .mockResolvedValue({ status: true, executedCalls: 1, prunedCalls: 0 });
  const error = await run().catch((reason: unknown) => reason);
  expect(describeError(error).headline).toMatch(/merged back into your trade wallet/);
});
