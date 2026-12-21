import { OPTIMISM_MAX_TX_GAS } from "@/utils/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spareGas } from "./spareGas";

const estimateGas = vi.hoisted(() => vi.fn());
vi.mock("@wagmi/core", () => ({ estimateGas }));
vi.mock("@/config/wagmi", () => ({ config: {} }));

const call = { account: "0x1", to: "0x2", data: "0x3" } as const;

describe("spareGas", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is half as much again as the estimate for this very call on Optimism", async () => {
    estimateGas.mockResolvedValue(185_442n);
    expect(await spareGas(call)).toBe(278_163n);
    expect(estimateGas).toHaveBeenCalledWith({}, { ...call, chainId: 10 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never goes over what one transaction may use", async () => {
    estimateGas.mockResolvedValue(OPTIMISM_MAX_TX_GAS - 1n);
    expect(await spareGas(call)).toBe(OPTIMISM_MAX_TX_GAS);
  });

  it("leaves it to the wallet when the estimate is refused", async () => {
    estimateGas.mockRejectedValue(new Error("execution reverted"));
    expect(await spareGas(call)).toBeUndefined();
  });

  it("does not keep the person waiting for an estimate that never comes", async () => {
    estimateGas.mockReturnValue(new Promise(() => {}));
    const limit = spareGas(call);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await limit).toBeUndefined();
  });
});
