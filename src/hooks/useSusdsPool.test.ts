// What the wallet is asked to send for a swap in the USDC/sUSDS pool, and when nothing is.
import { decodeFunctionData } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UniswapRouterAbi } from "@/abis/UniswapRouterAbi";
import { collateral, UNISWAP_ROUTER_ADDRESSES } from "@/utils/constants";
import { minReceived, USDC } from "@/utils/susdsPool";
import { swapSusds, type SusdsQuote } from "./useSusdsPool";

const edges = vi.hoisted(() => ({
  readContract: vi.fn(),
  quote: vi.fn(),
  writeContract: vi.fn(),
  sendTransaction: vi.fn(),
}));

vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@wagmi/core", () => ({ readContract: edges.readContract }));
vi.mock("@/lib/on-chain/susdsRate", () => ({ fetchFullSusdsRate: async () => RATE }));
vi.mock("@/utils/onOptimism", () => ({
  writeContract: edges.writeContract,
  sendTransaction: edges.sendTransaction,
}));
vi.mock("@/lib/toastify", () => ({
  toastifyTx: async (send: () => Promise<unknown>) => {
    try {
      await send();
      return { status: true, receipt: {} };
    } catch (error) {
      return { status: false, error };
    }
  },
}));

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const ROUTER = UNISWAP_ROUTER_ADDRESSES[10];
const RATE = 1_120000000000000000n;
// 1,120 USDC is 1,000 sUSDS at the full rate
const OUT = 999n * 10n ** 18n;
const quote: SusdsQuote = {
  direction: "buy",
  amountIn: 1120_000000n,
  out: OUT,
  minOut: minReceived(OUT),
  gap: 0.001,
  isPartial: false,
};

const PRICE = 74854914781780000000000000000000000n;
let allowance: bigint;
let priceAfter: bigint;
/** What the pool quotes, in turn; the last one stays */
const pays = (...outs: bigint[]) => {
  edges.quote.mockImplementation(async () => [outs.length > 1 ? outs.shift()! : outs[0], priceAfter, 0, 0n]);
};

beforeEach(() => {
  Object.values(edges).forEach((edge) => edge.mockReset());
  allowance = 0n;
  priceAfter = PRICE;
  pays(OUT);
  edges.readContract.mockImplementation(async (_: unknown, call: { functionName: string }) => {
    if (call.functionName === "allowance") return allowance;
    if (call.functionName === "quoteExactInputSingle") return edges.quote();
    throw new Error(`unexpected read ${call.functionName}`);
  });
});

const sentSwap = () => {
  const { to, data } = edges.sendTransaction.mock.calls[0][1];
  const { functionName, args } = decodeFunctionData({ abi: UniswapRouterAbi, data });
  return { to, functionName, params: (args as readonly unknown[])[0] as Record<string, unknown> };
};

describe("swapSusds", () => {
  it("approves the exact amount, then swaps with the minimum that was shown", async () => {
    await swapSusds({ account: ACCOUNT, quote });

    expect(edges.writeContract).toHaveBeenCalledTimes(1);
    expect(edges.writeContract.mock.calls[0][1]).toMatchObject({
      account: ACCOUNT,
      address: USDC.address,
      functionName: "approve",
      args: [ROUTER, quote.amountIn],
    });
    const { to, functionName, params } = sentSwap();
    expect(to).toBe(ROUTER);
    expect(functionName).toBe("exactInputSingle");
    expect(String(params.tokenIn).toLowerCase()).toBe(USDC.address.toLowerCase());
    expect(String(params.tokenOut).toLowerCase()).toBe(collateral.address.toLowerCase());
    expect(params).toMatchObject({
      fee: 500,
      recipient: ACCOUNT,
      amountIn: quote.amountIn,
      amountOutMinimum: (OUT * 998n) / 1000n,
    });
  });

  it("pays sUSDS the other way", async () => {
    const out = 1119_000000n;
    pays(out);
    await swapSusds({
      account: ACCOUNT,
      quote: { direction: "sell", amountIn: 1000n * 10n ** 18n, out, minOut: minReceived(out), gap: 0.001, isPartial: false },
    });
    expect(edges.writeContract.mock.calls[0][1].address).toBe(collateral.address);
    expect(String(sentSwap().params.tokenIn).toLowerCase()).toBe(collateral.address.toLowerCase());
  });

  it("asks for no approval when there already is enough", async () => {
    allowance = quote.amountIn;
    await swapSusds({ account: ACCOUNT, quote });
    expect(edges.writeContract).not.toHaveBeenCalled();
    expect(edges.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when the pool no longer pays what was shown", async () => {
    pays(quote.minOut - 1n);
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toThrow("price moved");
    expect(edges.writeContract).not.toHaveBeenCalled();
    expect(edges.sendTransaction).not.toHaveBeenCalled();
  });

  it("does not swap when the price moved during the approval", async () => {
    pays(OUT, quote.minOut - 1n);
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toThrow("price moved");
    expect(edges.writeContract).toHaveBeenCalledTimes(1);
    expect(edges.sendTransaction).not.toHaveBeenCalled();
  });

  it("does not swap over 1% under the full rate, whatever was shown", async () => {
    const out = 989n * 10n ** 18n;
    pays(out);
    const bad = { ...quote, out, minOut: minReceived(out) };
    await expect(swapSusds({ account: ACCOUNT, quote: bad })).rejects.toThrow("price moved");
    expect(edges.writeContract).not.toHaveBeenCalled();
  });

  it("does not send an order the pool would fill only in part", async () => {
    priceAfter = 4295128740n;
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toThrow("price moved");
    expect(edges.writeContract).not.toHaveBeenCalled();
  });

  it("stops after a refused approval", async () => {
    const refused = new Error("User rejected the request.");
    edges.writeContract.mockRejectedValue(refused);
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toBe(refused);
    expect(edges.sendTransaction).not.toHaveBeenCalled();
  });

  it.each([
    "execution reverted: Too little received",
    "The transaction reverted on chain.",
  ])("says in plain words that the swap was refused: %s", async (reason) => {
    edges.sendTransaction.mockRejectedValue(new Error(reason));
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toThrow(
      "The swap was refused, so nothing was converted.",
    );
  });
});
