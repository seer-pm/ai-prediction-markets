import { expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/config/wagmi", () => ({ config: {} }));
vi.mock("@wagmi/core", () => ({ readContract: (_: unknown, call: unknown) => read(call) }));

import { dataFee, formatEthUp } from "./runGas";

it("asks the network's fee contract about each transaction, and keeps twice that", async () => {
  read.mockImplementation(async ({ args }: { args: [bigint] }) => args[0] * 10n);
  await expect(dataFee([100, 300], 1_000_000n)).resolves.toBe(8_000n);
});

it("keeps a tenth of the gas when that cannot be read, so a run is not stopped by it", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  read.mockRejectedValue(new Error("HTTP request failed."));
  await expect(dataFee([100], 1_000_000n)).resolves.toBe(100_000n);
});

it("writes ETH rounded up to two digits, never as 0 or in powers of ten", () => {
  expect(formatEthUp(25_498_300_000_000n)).toBe("0.000026");
  expect(formatEthUp(101_441_900_000_000n)).toBe("0.00011");
  expect(formatEthUp(1n)).toBe("0.000000000000000001");
});
