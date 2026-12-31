// What the wallet is asked to send for a swap in the USDC/sUSDS pool, and when nothing is.
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, type Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UniswapRouterAbi } from "@/abis/UniswapRouterAbi";
import { collateral, UNISWAP_ROUTER_ADDRESSES } from "@/utils/constants";
import { WalletStopError } from "@/utils/walletGuard";
import { doneBefore, TradeError, UnconfirmedError } from "@/utils/errors";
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
  writeContract: () => edges.writeContract,
  sendTransaction: () => edges.sendTransaction,
}));
vi.mock("@/lib/toastify", () => ({
  toastifyTx: async (send: () => Promise<unknown>) => {
    try {
      await send();
      return { status: true, receipt: receipt() };
    } catch (error) {
      return { status: false, error, hash: (error as { sent?: string }).sent };
    }
  },
}));

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const POOL = "0x2222222222222222222222222222222222222222";
const HASH = "0xabc";
const transfer = (address: Address, from: Address, to: Address, value: bigint) => ({
  address,
  topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});
/** The pool paid a little less than the quote, as it can */
const receipt = () => ({
  transactionHash: HASH,
  logs: [
    transfer(USDC.address, ACCOUNT, POOL, 1120_000000n),
    transfer(collateral.address, POOL, ACCOUNT, OUT - 5n),
  ],
});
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

  it("answers with what the chain moved, not with the quote", async () => {
    await expect(swapSusds({ account: ACCOUNT, quote })).resolves.toEqual({
      direction: "buy",
      hash: HASH,
      paid: 1120_000000n,
      got: OUT - 5n,
    });
  });

  it("never calls one that can still go through a failure", async () => {
    const unconfirmed = new UnconfirmedError(HASH);
    edges.sendTransaction.mockRejectedValue(unconfirmed);
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toBe(unconfirmed);
  });

  it("a No to the swap says that the approval before it went through, a No to the approval does not", async () => {
    const no = () => new Error("User rejected the request.");
    edges.sendTransaction.mockImplementation(async () => Promise.reject(no()));
    const later = await swapSusds({ account: ACCOUNT, quote }).catch((error) => error);
    expect(doneBefore(later)).toMatch(/^Nothing was converted, and your USDC is still in your wallet\. The approval before it went through/);

    edges.writeContract.mockImplementation(async () => Promise.reject(no()));
    expect(doneBefore(await swapSusds({ account: ACCOUNT, quote }).catch((error) => error))).toBeUndefined();

    // approved long ago: this press sent nothing
    allowance = quote.amountIn;
    expect(doneBefore(await swapSusds({ account: ACCOUNT, quote }).catch((error) => error))).toBeUndefined();
  });

  it("a wallet that changed accounts after the approval says it too", async () => {
    edges.sendTransaction.mockRejectedValue(new WalletStopError("Gone."));
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toMatchObject({
      note: expect.stringMatching(/^Nothing was converted.*The approval before it went through/),
    });
  });

  it("links the transaction that reverted", async () => {
    edges.sendTransaction.mockRejectedValue(
      Object.assign(new TradeError("The transaction reverted on chain."), { sent: HASH }),
    );
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toMatchObject({
      message: "The swap was refused, so nothing was converted.",
      hash: HASH,
    });
  });

  it("says that nothing was converted when the network does not answer before it", async () => {
    edges.readContract.mockRejectedValue(new Error("HTTP request failed."));
    await expect(swapSusds({ account: ACCOUNT, quote })).rejects.toThrow(
      "The network did not answer, so nothing was converted.",
    );
    expect(edges.writeContract).not.toHaveBeenCalled();
    expect(edges.sendTransaction).not.toHaveBeenCalled();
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
