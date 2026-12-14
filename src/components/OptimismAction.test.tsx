// The button of a wallet dialog: what stands in its place on another network or without a wallet, and that the
// dialog outlives a wallet that drops out or moves to another account.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const A = "0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa";
const B = "0xbbbbBBBBbbbbBBBBbbbbBBBBbbbbBBBBbbbbBBBB";
const wallet = vi.hoisted(() => ({
  state: {} as { address?: string; isConnected: boolean; chainId?: number },
  switchToOptimism: vi.fn(),
  open: vi.fn(),
}));
vi.mock("wagmi", () => ({ useAccount: () => wallet.state }));
vi.mock("@reown/appkit/react", () => ({ useAppKit: () => ({ open: wallet.open }) }));
vi.mock("@/utils/onOptimism", () => ({ switchToOptimism: wallet.switchToOptimism }));

import { TooltipProvider } from "@/components/ui";
import { useHoldWallet, useWalletAccount } from "@/stores/walletHoldStore";
import { AccountChangedError, DISCONNECTED, SWITCH_REFUSED, WalletStopError, withNote } from "@/utils/walletGuard";
import { AmountDialog } from "./trade/AmountDialog";
import { OptimismAction } from "./OptimismAction";

const on = (chainId: number) => ({ address: A, isConnected: true, chainId });
const gone = { address: undefined, isConnected: false, chainId: undefined };

beforeEach(() => {
  wallet.state = on(10);
});
afterEach(cleanup);

describe("OptimismAction", () => {
  const action = (props: { busy?: boolean; error?: unknown } = {}) => (
    <OptimismAction form="f" {...props}>
      <button>Deposit</button>
    </OptimismAction>
  );

  it("leaves the button alone on Optimism", () => {
    const { container } = render(action());
    expect(container.textContent).toBe("Deposit");
  });

  it("asks for the switch elsewhere, with the reason, and holds the form", async () => {
    wallet.state = on(8453);
    const { container } = render(action());
    expect(screen.queryByText("Deposit")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Your wallet is on Base. This needs Optimism.");
    // a disabled submit button is what keeps Enter in the amount from submitting the form
    const held = container.querySelector<HTMLButtonElement>("button[type=submit][form=f]");
    expect(held?.disabled).toBe(true);

    wallet.switchToOptimism.mockRejectedValueOnce(new WalletStopError(SWITCH_REFUSED));
    await act(async () => fireEvent.click(screen.getByText("Switch to Optimism")));
    expect(screen.getByRole("status").textContent).toBe(SWITCH_REFUSED);
  });

  it("leaves a run that is under way alone, wherever the wallet is", () => {
    wallet.state = on(1);
    const { container } = render(action({ busy: true }));
    expect(container.textContent).toBe("Deposit");
  });

  it("says that the wallet dropped out, and where the money is, until it is back", () => {
    wallet.state = gone;
    const error = withNote(new WalletStopError(DISCONNECTED), A, (owner) => `It is with ${owner}.`);
    const { rerender } = render(action({ error }));
    expect(screen.getByRole("status").textContent).toBe(`${DISCONNECTED} It is with 0xAAAA…aaaa.`);
    fireEvent.click(screen.getByText("Connect wallet"));
    expect(wallet.open).toHaveBeenCalled();
    wallet.state = on(10);
    rerender(action({ error }));
    expect(screen.getByRole("status").textContent).toBe("It is with 0xAAAA…aaaa.");
    expect(screen.getByText("Deposit")).toBeTruthy();
  });

  it("names the account to go back to, until the wallet is on it", () => {
    wallet.state = { ...on(10), address: B };
    const error = new AccountChangedError(A);
    const { rerender } = render(action({ error }));
    expect(screen.getByRole("status").textContent).toContain("Change it back to 0xAAAA…aaaa");
    wallet.state = on(10);
    rerender(action({ error }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("the account an open dialog is for", () => {
  const Account = () => <p data-testid="account">{useWalletAccount() ?? "none"}</p>;
  const Dialog = ({ busy, done }: { busy?: boolean; done?: boolean }) => {
    useHoldWallet(!!busy || !!done, true);
    return done ? <button>Done</button> : <OptimismAction busy={busy}>go</OptimismAction>;
  };
  const page = (dialog?: { busy?: boolean; done?: boolean }) => (
    <>
      <Account />
      {dialog && <Dialog {...dialog} />}
    </>
  );
  const account = () => screen.getByTestId("account").textContent;

  it("stays when the wallet drops out, and follows it to another account", () => {
    const { rerender } = render(page({}));
    wallet.state = gone;
    rerender(page({}));
    expect(account()).toBe(A);
    wallet.state = { ...on(10), address: B };
    rerender(page({}));
    expect(account()).toBe(B);
    wallet.state = gone;
    rerender(page());
    expect(account()).toBe("none");
  });

  it("stays through a run and its receipt, whatever the wallet does", () => {
    const { rerender } = render(page({}));
    rerender(page({ busy: true }));
    wallet.state = { ...on(10), address: B };
    rerender(page({ busy: true }));
    expect(account()).toBe(A);
    wallet.state = gone;
    rerender(page({ done: true }));
    expect(account()).toBe(A);
    rerender(page());
    expect(account()).toBe("none");
  });
});

describe("an amount against the balance", () => {
  const E18 = 10n ** 18n;
  const sent = vi.fn();
  const Deposit = ({ balance, unreadable }: { balance?: bigint; unreadable?: boolean }) => {
    const [open, setOpen] = useState(true);
    return (
      <TooltipProvider>
        <AmountDialog
          open={open}
          onOpenChange={setOpen}
          title="Deposit"
          submitLabel="Send"
          balance={balance === undefined ? undefined : { value: balance, decimals: 18 }}
          balanceUnreadable={unreadable}
          unit="sUSDS"
          isPending={false}
          isError={false}
          error={null}
          errorTitle="Deposit failed"
          onReset={() => {}}
          onSubmit={sent}
        />
      </TooltipProvider>
    );
  };
  const type = async (value: string) =>
    act(async () => void fireEvent.change(screen.getByPlaceholderText("0.00"), { target: { value } }));
  const submit = async () => act(async () => void fireEvent.submit(document.querySelector("form")!));

  it("refuses the smallest unit too much and takes exactly all of it", async () => {
    sent.mockReset();
    render(<Deposit balance={25n * E18 + 1n} />);
    await type("25.000000000000000002");
    await submit();
    expect(sent).not.toHaveBeenCalled();
    await type("25.000000000000000001");
    await submit();
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("says that the balance is not there yet, and takes the amount once it is", async () => {
    sent.mockReset();
    const { rerender } = render(<Deposit />);
    await type("25");
    expect(await screen.findByText("Still reading your balance.")).toBeTruthy();
    await act(async () => rerender(<Deposit unreadable />));
    expect(await screen.findByText(/could not be read/)).toBeTruthy();
    await act(async () => rerender(<Deposit balance={25n * E18} />));
    expect(screen.queryByText(/could not be read|Still reading/)).toBeNull();
    expect(screen.getByText("Send").closest("button")!.disabled).toBe(false);
  });
});
