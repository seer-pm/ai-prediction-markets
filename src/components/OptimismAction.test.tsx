// The button of a wallet dialog: what stands in its place on another network or without a wallet, and that the
// dialog outlives a wallet that drops out or moves to another account.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const A = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
const B = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";
const wallet = vi.hoisted(() => ({
  state: {} as { address?: string; isConnected: boolean; chainId?: number },
  switchToOptimism: vi.fn(),
  open: vi.fn(),
}));
vi.mock("wagmi", () => ({ useAccount: () => wallet.state }));
vi.mock("@reown/appkit/react", () => ({ useAppKit: () => ({ open: wallet.open }) }));
vi.mock("@/utils/onOptimism", () => ({ switchToOptimism: wallet.switchToOptimism }));

import { TooltipProvider } from "@/components/ui";
import { useHoldPressesAfterSwitch } from "@/hooks/useHoldPressesAfterSwitch";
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
    expect(screen.getByRole("status").textContent).toContain("Your wallet is on Base. This needs Optimism.");
    // a disabled submit button is what keeps Enter in the amount from submitting the form
    const held = container.querySelector<HTMLButtonElement>("button[type=submit][form=f]");
    expect(held?.disabled).toBe(true);

    wallet.switchToOptimism.mockRejectedValueOnce(new WalletStopError(SWITCH_REFUSED));
    await act(async () => fireEvent.click(screen.getByText("Switch to Optimism")));
    expect(screen.getByRole("status").textContent).toContain(SWITCH_REFUSED);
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
    expect(screen.getByRole("status").textContent).toContain(`${DISCONNECTED} It is with 0xaAaA…aaAa.`);
    fireEvent.click(screen.getByText("Connect wallet"));
    expect(wallet.open).toHaveBeenCalled();
    wallet.state = on(10);
    rerender(action({ error }));
    expect(screen.getByRole("status").textContent).toContain("It is with 0xaAaA…aaAa.");
    expect(screen.getByText("Deposit")).toBeTruthy();
  });

  it("names the account to go back to, until the wallet is on it", () => {
    wallet.state = { ...on(10), address: B };
    const error = new AccountChangedError(A);
    const { rerender } = render(action({ error }));
    expect(screen.getByRole("status").textContent).toContain("Change it back to 0xaAaA…aaAa");
    wallet.state = on(10);
    rerender(action({ error }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("the button that takes the switch's place", () => {
  const pressed = vi.fn();
  const submitted = vi.fn();
  const other = vi.fn();
  const Page = ({ children }: { children: ReactNode }) => {
    useHoldPressesAfterSwitch();
    return <>{children}</>;
  };
  const view = () => (
    <Page>
      <button onClick={other}>Sell all positions</button>
      <form id="f" onSubmit={(event) => (event.preventDefault(), submitted())}>
        <OptimismAction form="f">
          <button type="submit" onClick={pressed}>Deposit</button>
        </OptimismAction>
      </form>
    </Page>
  );
  const press = () => fireEvent.click(screen.getByText("Deposit"));
  beforeEach(() => [pressed, submitted, other].forEach((spy) => spy.mockReset()));
  afterEach(() => vi.useRealTimers());

  it("takes no press for 600 ms after a wallet that switched at once, then takes one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    wallet.state = on(8453);
    wallet.switchToOptimism.mockResolvedValueOnce(undefined);
    const { rerender } = render(view());
    await act(async () => fireEvent.click(screen.getByText("Switch to Optimism")));
    wallet.state = on(10);
    rerender(view());

    // The second press of a double click lands here, or on a button that moved up into the gap.
    // Enter in a field of the form clicks the submit button, or submits the form.
    press();
    fireEvent.click(screen.getByText("Sell all positions"));
    act(() => void vi.advanceTimersByTime(450));
    press();
    fireEvent.submit(document.querySelector("form")!);
    expect(pressed).not.toHaveBeenCalled();
    expect(submitted).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();

    act(() => void vi.advanceTimersByTime(200));
    press();
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(submitted).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Sell all positions"));
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("takes a press at once when the wallet was on Optimism all along, or connects there", () => {
    const { rerender } = render(view());
    press();
    expect(submitted).toHaveBeenCalledTimes(1);
    wallet.state = gone;
    rerender(view());
    wallet.state = on(10);
    rerender(view());
    press();
    expect(submitted).toHaveBeenCalledTimes(2);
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

  it("is the same account when a phone names it in lowercase", () => {
    const { rerender } = render(page({}));
    wallet.state = { ...on(10), address: A.toLowerCase() };
    rerender(page({}));
    expect(account()).toBe(A);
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
          of="deposit"
          open={open}
          onOpenChange={setOpen}
          title="Deposit"
          submitLabel="Send"
          onReadBalance={vi.fn()}
          money="in your wallet"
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

  it("can be closed while a request is out once the wallet is gone, and forgets the request", async () => {
    const forget = vi.fn();
    const Pending = () => {
      const [open, setOpen] = useState(true);
      return (
        <TooltipProvider>
          <AmountDialog
            of="deposit"
            open={open}
            onOpenChange={setOpen}
            title="Deposit"
            submitLabel="Send"
            onReadBalance={vi.fn()}
            money="in your wallet"
            balance={{ value: E18, decimals: 18 }}
            unit="sUSDS"
            isPending
            isError={false}
            error={null}
            errorTitle="Deposit failed"
            onReset={forget}
            onSubmit={sent}
          />
        </TooltipProvider>
      );
    };
    const { rerender } = render(<Pending />);
    const cancel = () => screen.getByText("Cancel").closest("button")!;
    // A connected wallet is still deciding: the dialog stays
    expect(cancel().disabled).toBe(true);
    expect(screen.queryByLabelText("Close")).toBeNull();

    wallet.state = gone;
    rerender(<Pending />);
    expect(cancel().disabled).toBe(false);
    await act(async () => void fireEvent.click(cancel()));
    expect(forget).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Deposit")).toBeNull();
  });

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
