import { beforeEach, describe, expect, it, vi } from "vitest";
import { BaseError, ContractFunctionRevertedError, createPublicClient, custom, parseAbi } from "viem";
import type { Execution } from "@/hooks/useCheck7702Support";
import type { UniswapQuoteTradeResult } from "@/types";
import { OPTIMISM_MAX_TX_GAS } from "@/utils/constants";

const readContract = vi.fn();
vi.mock("@wagmi/core", async (real) => ({ ...(await real<object>()), readContract: (_: unknown, asked: unknown) => readContract(asked) }));
vi.mock("@/config/wagmi", () => ({ config: {} }));

import { getUniswapQuoteFast, isRefusal } from "./getQuoteFast";
import { settleWithRetry } from "./settleWithRetry";
import { LargerThanPoolError, leftUnsold, nothingToSell, saleBatches, wholeSale } from "./wholeSale";

const [LOW, HIGH] = ["0x0000000000000000000000000000000000000001", "0x00000000000000000000000000000000000000ff"] as const;
const token = (address: `0x${string}`, symbol = "DOWN") => ({ address, symbol, decimals: 18 });
const usual = (...[amount, outcome, money, action, own]: Parameters<ReturnType<typeof wholeSale>>) => getUniswapQuoteFast(10, undefined, amount, outcome, money, action, own);
const sell = (outcome: `0x${string}` = LOW) => wholeSale(usual)("5", token(outcome), token(outcome === LOW ? HIGH : LOW), "sell");
type Asked = { gas?: bigint; args: [{ sqrtPriceLimitX96: bigint }] };
const refusal = () => new BaseError("reverted", { cause: new ContractFunctionRevertedError({ abi: [], functionName: "quote" }) });

beforeEach(() => void readContract.mockReset());

describe("the price of a whole holding", () => {
  it.each([
    ["first", LOW, 1e-9],
    ["second", HIGH, 1e9],
  ] as const)("is asked with a far limit instead of none, for the %s token of a pool", async (_, outcome, price) => {
    readContract.mockResolvedValue([10n ** 18n, 2n ** 96n, 0, 200_000n]);
    expect(await sell(outcome)).toMatchObject({ value: 10n ** 18n, isPoolEmptied: false, sqrtPriceLimitX96: undefined });
    const [{ gas, args }] = readContract.mock.calls[0] as [Asked];
    expect(gas).toBeUndefined();
    expect((Number(args[0].sqrtPriceLimitX96) / 2 ** 96) ** 2 / price).toBeCloseTo(1, 4);
  });

  it("asks a refused price again alone, with gas of its own, and believes that answer", async () => {
    readContract.mockImplementation(async ({ gas }: Asked) => {
      if (!gas) throw refusal();
      return [10n ** 18n, 2n ** 96n, 0, 200_000n];
    });
    expect(await sell()).toMatchObject({ value: 10n ** 18n });
    expect(readContract.mock.calls.map(([{ gas }]) => gas)).toEqual([undefined, OPTIMISM_MAX_TX_GAS]);
  });

  it.each([
    ["the pool's money ends first", async ({ args }: Asked) => [10n ** 18n, args[0].sqrtPriceLimitX96, 0, 6_000_000n]],
    ["the pool refuses it alone too", () => Promise.reject(refusal())],
    ["the pool offers nothing", async () => [0n, 2n ** 96n, 0, 100_000n]],
    ["no transaction can hold it", async () => [10n ** 18n, 2n ** 96n, 0, OPTIMISM_MAX_TX_GAS]],
  ])("says that the pool can't buy it where %s, without asking three times", async (_, answer) => {
    readContract.mockImplementation(answer);
    const { failed } = await settleWithRetry(["Proposal"], () => sell());
    expect(failed[0].error).toBeInstanceOf(LargerThanPoolError);
    expect(readContract.mock.calls.length).toBeLessThanOrEqual(2);
    expect(leftUnsold([{ row: "Proposal", error: failed[0].error }], (row) => row)).toEqual({ tooLarge: ["Proposal (DOWN)"], skippedMarkets: [] });
  });

  it("does not take a failed read for a full pool", async () => {
    readContract.mockRejectedValue(new BaseError("fetch failed"));
    await expect(sell()).rejects.toThrow("fetch failed");
    expect(readContract).toHaveBeenCalledTimes(1);
  });
});

/** What the library makes of a node's error, which is what the code has to read */
it.each([
  ["a refusal without a reason", { code: 3, message: "execution reverted", data: "0x" }, true],
  ["a refusal that a node gives no data for", { code: 3, message: "execution reverted" }, true],
  ["a refusal with a reason", { code: 3, message: "execution reverted: SPL", data: `0x08c379a0${"20".padStart(64, "0")}${"3".padStart(64, "0")}${"53504c".padEnd(64, "0")}` }, true],
  ["a refusal under a general code", { code: -32603, message: "execution reverted" }, true],
  ["a node with a fault of its own", { code: -32603, message: "Internal error" }, false],
  ["a node that is too busy", { code: -32005, message: "limit exceeded" }, false],
])("reads the node's own words: %s", async (_, answer, isRefused) => {
  const request = async () => {
    throw Object.assign(new Error(answer.message), answer);
  };
  const client = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) });
  const error = await client
    .readContract({ address: `0x${"1".repeat(40)}`, abi: parseAbi(["function quote() view returns (uint256)"]), functionName: "quote" })
    .catch((e: unknown) => e);
  expect(isRefusal(error)).toBe(isRefused);
});

it("tells holdings too large for their pool from prices that could not be read", () => {
  const unsold = leftUnsold(
    [
      { row: "a", error: new LargerThanPoolError("UP") },
      { row: "a", error: new LargerThanPoolError("DOWN") },
      { row: "b", error: new Error("timeout") },
      { row: "b", error: new Error("timeout") },
    ],
    (row) => row,
  );
  expect(unsold).toEqual({ tooLarge: ["a (UP)", "a (DOWN)"], skippedMarkets: ["b"] });
  expect(nothingToSell(unsold)).toBe("No position could be priced to sell");
  expect(nothingToSell({ ...unsold, skippedMarkets: [] })).toBe("No pool can buy what you hold");
  expect(nothingToSell({ tooLarge: [], skippedMarkets: [] })).toBe("Nothing left to sell after merging");
});

describe("the transactions of a whole sale", () => {
  const sales = (gas: (bigint | undefined)[]) => {
    const quotes = gas.map((gasEstimate) => ({ gasEstimate }) as UniswapQuoteTradeResult);
    return [quotes, gas.map((_, i) => [`approve ${i}`, `swap ${i}`] as unknown as Execution[])] as const;
  };
  const sizes = (gas: (bigint | undefined)[], most = 40) => saleBatches(...sales(gas), most).map((calls) => calls.length / 2);

  it("hold at most so many calls", () => {
    expect(sizes(Array(45).fill(100_000n))).toEqual([20, 20, 5]);
    expect(sizes(Array(45).fill(50_000n), 100)).toEqual([45]);
  });

  it("hold less where the sales take more gas, and a very large one goes alone", () => {
    expect(sizes(Array(6).fill(3_000_000n))).toEqual([3, 3]);
    expect(sizes([200_000n, 14_000_000n, 200_000n, 200_000n])).toEqual([1, 1, 2]);
    expect(sizes(Array(40).fill(undefined))).toEqual([16, 16, 8]);
  });

  it("keep every call, once and in order", () => {
    const [quotes, groups] = sales([9_000_000n, 100_000n, 5_000_000n, 5_000_000n, undefined]);
    expect(saleBatches(quotes, groups, 40).flat()).toEqual(groups.flat());
  });
});
