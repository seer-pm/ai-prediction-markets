import { beforeEach, describe, expect, it, vi } from "vitest";

const chainSide = vi.hoisted(() => ({ spareGas: vi.fn(), writeContract: vi.fn() }));
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@/config/queryClient", () => ({ queryClient: {} }));
vi.mock("@/lib/on-chain/spareGas", () => ({ spareGas: chainSide.spareGas }));
vi.mock("@/utils/onOptimism", () => ({ writeContract: () => chainSide.writeContract }));
vi.mock("@/lib/toastify", () => ({
  toastifyTx: async (send: () => Promise<string>) => ({ status: true, receipt: { transactionHash: await send() } }),
}));

import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { decodeFunctionData } from "viem";
import { sendBatch } from "./send";

const calls = [{ to: "0x0000000000000000000000000000000000000003", data: "0x1234" }] as const;
const send = () =>
  sendBatch({
    account: "0x1", tradeExecutor: "0x2", calls: [...calls], sending: "", done: "", subtitle: () => "", nothing: "", refused: ["", ""],
  });

describe("what the box and the limit orders send", () => {
  beforeEach(() => chainSide.writeContract.mockReset().mockResolvedValue("0x9"));

  it("carries spare gas, worked out for these very calls", async () => {
    chainSide.spareGas.mockResolvedValue(300_000n);
    await send();
    const { data, ...from } = chainSide.spareGas.mock.calls.at(-1)![0];
    expect(from).toEqual({ account: "0x1", to: "0x2" });
    expect(decodeFunctionData({ abi: TradeExecutorAbi, data })).toMatchObject({ functionName: "batchExecute", args: [calls] });
    expect(chainSide.writeContract.mock.calls[0][1]).toMatchObject({ account: "0x1", address: "0x2", gas: 300_000n, args: [calls] });
  });

  it("goes out without any when there is no estimate: the wallet makes its own", async () => {
    chainSide.spareGas.mockResolvedValue(undefined);
    expect((await send()).transactionHash).toBe("0x9");
    expect(chainSide.writeContract.mock.calls[0][1].gas).toBeUndefined();
  });
});
