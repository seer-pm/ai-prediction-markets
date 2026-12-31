import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const orders = vi.hoisted(() => ({ now: {} as { data?: object[]; isUnread?: boolean; isLooking?: boolean } }));
vi.mock("@/hooks/useOrderBook", () => ({ usePlacedOrders: () => orders.now }));
vi.mock("@/components/OptimismAction", () => ({ OptimismAction: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/stores/walletHoldStore", () => ({ useHoldWallet: () => {} }));
vi.mock("@/hooks/useTradeWalletStatus", () => ({ useTradeWalletStatus: () => ({ tradeExecutor: "0xwallet" }) }));
const holdings = vi.hoisted(() => ({ isUnread: false, readAgain: vi.fn() }));
vi.mock("@/hooks/useUnreadBalances", () => ({ useUnreadBalances: () => holdings }));

import { RedeemL2Interface } from "./RedeemL2Interface";

const progress = { current: undefined, reset: () => {} } as never;

describe("the Redeem window, with something to redeem and no payout to show", () => {
  afterEach(cleanup);
  const show = (now: typeof orders.now) => {
    orders.now = now;
    render(
      <RedeemL2Interface
        open onOpenChange={() => {}} isError={false} error={null} isPending={false} isSuccess={false}
        progress={progress} reset={() => {}} onRedeem={() => {}} isLoading={false} hasRedeemable
      />,
    );
    expect(screen.getByRole("button", { name: "Redeem" })).toBeTruthy();
  };

  it("names the limit orders it leaves out, and says when they could not be read, or are still being read", () => {
    show({ data: [{}], isUnread: false });
    expect(screen.getByText("1 limit order not included")).toBeTruthy();
    cleanup();
    show({ isUnread: true });
    expect(screen.getByText("Your limit orders could not be read")).toBeTruthy();
    cleanup();
    show({ isLooking: true });
    expect(screen.getByText("Still looking for your limit orders")).toBeTruthy();
    cleanup();
    show({ data: [], isUnread: false });
    expect(screen.queryByText(/limit order/i)).toBeNull();
  });
});

describe("the Redeem window, once the wallet holds nothing more", () => {
  afterEach(cleanup);
  const show = (isSuccess: boolean) => {
    orders.now = { data: [], isUnread: false };
    render(
      <RedeemL2Interface
        open onOpenChange={() => {}} isError={false} error={null} isPending={false} isSuccess={isSuccess}
        progress={progress} reset={() => {}} onRedeem={() => {}} isLoading={false} hasRedeemable={false}
      />,
    );
  };

  it("says there is nothing to redeem, but not under the receipt of the run that redeemed it", () => {
    show(false);
    expect(screen.getByText("No settled positions to redeem")).toBeTruthy();
    cleanup();
    show(true);
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(screen.queryByText("No settled positions to redeem")).toBeNull();
  });
});

describe("the Redeem window, when what the wallet holds could not be read", () => {
  afterEach(() => {
    cleanup();
    holdings.isUnread = false;
  });

  it("says so and asks again, never that there is nothing", () => {
    orders.now = { data: [] };
    holdings.isUnread = true;
    render(
      <RedeemL2Interface
        open onOpenChange={() => {}} isError={false} error={null} isPending={false} isSuccess={false}
        progress={progress} reset={() => {}} onRedeem={() => {}} isLoading={false} hasRedeemable={false}
      />,
    );
    expect(screen.getByRole("alert").textContent).toMatch(/Could not read what you hold.*safe in your trade wallet/);
    expect(screen.queryByText("No settled positions to redeem")).toBeNull();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(holdings.readAgain).toHaveBeenCalledTimes(1);
  });
});
