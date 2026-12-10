import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const w = vi.hoisted(() => ({
  account: "0x00000000000000000000000000000000000000a1" as string | undefined,
  current: "0x00000000000000000000000000000000000000e1",
  deprecated: undefined as string | undefined,
  held: {} as Record<string, Record<string, boolean>>,
  oldWallet: false,
  toggle: () => {},
}));

vi.mock("wagmi", () => ({ useAccount: () => ({ address: w.account }) }));
vi.mock("@reown/appkit/react", () => ({ useAppKit: () => ({ open: () => {} }) }));
vi.mock("@/hooks/useCheckTradeExecutorCreated", () => ({
  useCheckNewTradeExecutorCreated: () => ({ data: { isCreated: true, predictedAddress: w.current } }),
  useCheckOldTradeExecutorCreated: () => ({
    data: w.deprecated ? { isCreated: true, predictedAddress: w.deprecated } : { isCreated: false },
  }),
}));
vi.mock("@/hooks/useRedeemableScan", () => ({
  useRedeemableScan: () => ({ data: { checkedAt: 0, executors: [], wallets: w.held } }),
}));
vi.mock("@/stores/walletStore", () => ({
  useWalletStore: (pick: (s: { isUseOldWallet: boolean; toggleIsUseOldWallet: () => void }) => unknown) =>
    pick({ isUseOldWallet: w.oldWallet, toggleIsUseOldWallet: w.toggle }),
}));

import { RunEndedView } from "./RunEndedView";

const octant = { id: "octant", label: "Octant" };
const redeemButton = () => screen.getByRole("button", { name: /redeem/i }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  w.account = "0x00000000000000000000000000000000000000a1";
  w.deprecated = undefined;
  w.held = {};
  w.oldWallet = false;
});

describe("RunEndedView", () => {
  it("shows no upload or run step, only the redeem part, and opens the contest", () => {
    w.held = { [w.current]: { octant: true } };
    const open = vi.fn();
    const { container } = render(<RunEndedView contest={octant} settlement="all" onOpenContest={open} />);
    expect(container.textContent).toMatch(/Octant has ended and its result is in/);
    expect(container.textContent).toMatch(/Your trade wallet holds winning positions here/);
    expect(container.textContent).not.toMatch(/upload|preview|run the strategy/i);
    fireEvent.click(redeemButton());
    expect(open).toHaveBeenCalledWith("octant");
  });

  it("keeps Redeem disabled until the result is in, and claims nothing about holdings", () => {
    w.held = { [w.current]: { octant: false } };
    const { container } = render(<RunEndedView contest={octant} settlement="none" onOpenContest={() => {}} />);
    expect(container.textContent).toMatch(/result is not in yet, and redeeming opens once it is/);
    expect(container.textContent).not.toMatch(/holds nothing/);
    expect(redeemButton().disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Open Octant" })).toBeTruthy();
  });

  it("asks a visitor without a wallet to connect one", () => {
    w.account = undefined;
    const { container } = render(<RunEndedView contest={octant} settlement="all" onOpenContest={() => {}} />);
    expect(container.textContent).toMatch(/Connect your wallet to see/);
    expect(screen.getByRole("button", { name: "Connect wallet" })).toBeTruthy();
  });

  it("says when part of the result is in and nothing settled so far is held", () => {
    w.held = { [w.current]: { "round2-l2": false } };
    const { container } = render(
      <RunEndedView contest={{ id: "round2-l2", label: "Round 2 · L2" }} settlement="some" onOpenContest={() => {}} />,
    );
    expect(container.textContent).toMatch(/part of its result is in/);
    expect(container.textContent).toMatch(/nothing to redeem in the markets settled so far/);
    expect(redeemButton().disabled).toBe(false);
  });

  it("switches to the deprecated wallet that holds the claim before opening the contest", () => {
    w.deprecated = "0x00000000000000000000000000000000000000d1";
    w.held = { [w.deprecated]: { round2: true } };
    const toggle = vi.fn();
    w.toggle = toggle;
    const open = vi.fn();
    render(<RunEndedView contest={{ id: "round2", label: "Round 2 · Originality" }} settlement="all" onOpenContest={open} />);
    fireEvent.click(screen.getByRole("button", { name: "Switch wallet and redeem →" }));
    expect(toggle).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith("round2");
  });
});
