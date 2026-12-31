import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// Real: the wrapper that every transaction goes through, the store and the boxes. Held back: the chain and the wallet.
const net = vi.hoisted(() => ({ receipts: new Map<string, (receipt: object) => void>(), wallet: vi.fn() }));
vi.mock("@wagmi/core", () => ({
  waitForTransactionReceipt: (_: unknown, { hash }: { hash: string }) =>
    new Promise((resolve) => net.receipts.set(hash, resolve)),
  writeContract: () => new Promise((resolve) => net.wallet.mockImplementation(resolve)),
  getAccount: () => ({ addresses: [OWNER], chainId: 10, isConnected: true, connector: { getChainId: async () => 10 } }),
  watchAccount: () => () => {},
  ConnectorNotConnectedError: class extends Error {},
}));
vi.mock("@/config/wagmi", () => ({ config: {}, OPTIMISM_TRANSPORT: {} }));

import { handleTx, toastifyTx } from "@/lib/toastify";
import { writeContract } from "@/utils/onOptimism";
import { SentBefore } from "./SentBefore";
import { TxStatus } from "./TxStatus";

const OWNER = "0x1111111111111111111111111111111111111111";
const RUN = `0x${"aa".repeat(32)}` as const;
const DEPOSIT = `0x${"bb".repeat(32)}` as const;
const landed = (transactionHash: string) => ({ status: "success", blockNumber: 1n, transactionHash });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 350)));
const says = (container: HTMLElement) => container.textContent ?? "";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("a deposit beside a run that goes on in the background shows its own state alone", async () => {
  // A batch of the run is on its way
  const batch = handleTx(async () => RUN, { of: "run" });
  await settle();
  const { container } = render(<TxStatus of="deposit" busy />);
  await settle();
  expect(says(container)).not.toMatch(/Sent/);

  const deposit = toastifyTx(() => writeContract("deposit")({} as never, { account: OWNER } as never), { of: "deposit" });
  await settle();
  expect(says(container)).toMatch(/^Confirm in your wallet/);

  act(() => net.wallet(DEPOSIT));
  await settle();
  expect(says(container)).toMatch(/^Sent\. Waiting for Optimism/);
  expect(container.querySelector("a")!.href).toContain(DEPOSIT);

  // The run's batch lands first
  net.receipts.get(RUN)!(landed(RUN));
  await batch;
  await settle();
  expect(says(container)).toMatch(/^Sent\. Waiting for Optimism/);

  net.receipts.get(DEPOSIT)!(landed(DEPOSIT));
  await act(() => deposit);
});

it("a second tab does not say what became of a run that another tab may go on with", async () => {
  localStorage.setItem("deep:sent", JSON.stringify({ hash: RUN, at: Date.now() }));
  vi.stubGlobal("fetch", async () => ({ json: async () => ({ result: { status: "0x1" } }) }));
  const { container } = render(<SentBefore />);
  await settle();
  expect(says(container)).toMatch(/Your last transaction went through/);
  expect(says(container)).not.toMatch(/were not sent/);
  expect(says(container)).toMatch(/does not know if the parts after it were sent.*another tab/);
});
