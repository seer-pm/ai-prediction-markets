/** On the old trade wallet the way back to trading is in the trade card itself */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWalletStore } from "@/stores/walletStore";

const w = vi.hoisted(() => ({ connected: true, hasCurrent: true as boolean | undefined }));
vi.mock("wagmi", () => ({ useAccount: () => ({ isConnected: w.connected, isConnecting: false }) }));
vi.mock("@reown/appkit/react", () => ({ useAppKit: () => ({ open: () => {} }) }));
vi.mock("@/stores/walletHoldStore", () => ({ useWalletAccount: () => "0x00000000000000000000000000000000000000a1" }));
vi.mock("@/hooks/useCheckTradeExecutorCreated", async () => {
  const { useWalletStore: store } = await import("@/stores/walletStore");
  const current = () => ({ data: w.hasCurrent === undefined ? undefined : { isCreated: w.hasCurrent, predictedAddress: "0xe1" } });
  return {
    useCheckNewTradeExecutorCreated: current,
    useCheckTradeExecutorCreated: () => (store((s) => s.isUseOldWallet) ? { data: { isCreated: true, predictedAddress: "0x01d" } } : current()),
  };
});
vi.mock("@/hooks/useTokenBalance", () => ({ useTokenBalance: () => ({ data: { value: 5n }, isLoading: false }) }));
vi.mock("@/hooks/useCreateTradeExecutor", () => ({ useCreateTradeExecutor: () => ({ isPending: false, isError: false }) }));
vi.mock("@/hooks/useOtherNetwork", () => ({ useOtherNetwork: () => ({ isElsewhere: false }) }));
vi.mock("@/components/trade/DepositInterface", () => ({ DepositInterface: () => null }));

import { ReadinessRail } from "@/components/ReadinessRail";

beforeEach(() => {
  useWalletStore.setState({ isUseOldWallet: true });
  Object.assign(w, { connected: true, hasCurrent: true });
});
afterEach(cleanup);

it("says the old wallet can't trade, and one press goes to the current one, never back", () => {
  const { container } = render(<ReadinessRail variant="card" />);
  expect(container.textContent).toMatch(/old trade wallet.*can't trade.*still claim and withdraw/);
  const button = screen.getByRole("button", { name: "Use current wallet" });
  fireEvent.click(button);
  fireEvent.click(button); // the rest of a double click
  expect(useWalletStore.getState().isUseOldWallet).toBe(false);
  expect(container.textContent).toBe(""); // ready to trade: nothing left to say
});

it("leads to creating a trade wallet when there is no current one", () => {
  w.hasCurrent = false;
  render(<ReadinessRail variant="card" />);
  fireEvent.click(screen.getByRole("button", { name: "Set up a new trade wallet" }));
  expect(screen.getByRole("button", { name: "Create trade wallet" })).toBeTruthy();
});

it("promises no new wallet is needed while that is not known, and says nothing without a connected wallet", () => {
  w.hasCurrent = undefined;
  render(<ReadinessRail variant="card" />);
  expect(screen.getByRole("button", { name: "Use current wallet" })).toBeTruthy();
  cleanup();
  w.connected = false;
  const { container } = render(<ReadinessRail variant="card" />);
  expect(container.textContent).not.toMatch(/old trade wallet/);
  expect(screen.getByRole("button", { name: "Connect wallet" })).toBeTruthy();
});
