import { setTxState, type TxOf } from "@/stores/sentTxStore";
import type { TxPhase } from "@/types";
import { TradeError, UnconfirmedError, withDone } from "@/utils/errors";
import { WalletStopError } from "@/utils/walletGuard";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RunStatus } from "./trade/RunStatus";
import { TxStatus } from "./TxStatus";

const HASH = `0x${"ab".repeat(32)}`;
const NO = new Error("User rejected the request.");
const say = (state: object, of: TxOf = "deposit") => act(() => setTxState(of, { asking: undefined, isSent: false, hash: undefined, ...state }));
const text = () => document.querySelector(".st-box")?.textContent ?? "";
const kind = () => document.querySelector(".st-box")?.className.match(/is-(\w+)/)?.[1];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  for (const of of ["deposit", "run", "predictions"] as const) say({}, of);
  vi.useRealTimers();
});

it("says whose turn it is: the app's, the wallet's, the network's", () => {
  render(<TxStatus of="deposit" busy />);
  expect(text()).toBe(""); // most of the time the wallet opens at once
  act(() => void vi.advanceTimersByTime(400));
  expect(text()).toMatch(/Preparing the transaction/);
  say({ asking: "send" });
  expect(kind()).toBe("asks");
  expect(text()).toMatch(/Confirm in your wallet.*It is not sent until you do/);
  act(() => void vi.advanceTimersByTime(21_000));
  expect(text()).toMatch(/has not answered yet/);
  say({ isSent: true, hash: HASH });
  expect(kind()).toBe("working");
  expect(text()).toMatch(/Sent\. Waiting for Optimism.*nothing more to do in your wallet/);
  expect(screen.getByRole("link").getAttribute("href")).toContain(HASH);
  act(() => void vi.advanceTimersByTime(21_000));
  expect(text()).toMatch(/longer than usual.*do not send it again/);
});

it("a No is no failure, and says where the money is", () => {
  render(<TxStatus of="deposit" busy={false} error={NO} title="Deposit failed" money="in your wallet" />);
  expect(kind()).toBe("stopped");
  expect(text()).toBe("Nothing was sentYou rejected the request in your wallet. Your money is still in your wallet. ");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("a No to a later request says what went through before it, and never that nothing was sent", () => {
  const done = withDone(new Error("User rejected the request."), "The approval before it went through.");
  render(<TxStatus of="convert" busy={false} error={done} title="Conversion failed" money="in your wallet" />);
  expect(kind()).toBe("stopped");
  expect(text()).toBe("Stopped hereYou rejected the request in your wallet. The approval before it went through. ");
});

it("one that may still go through is not called failed", () => {
  render(<TxStatus of="deposit" busy={false} error={new UnconfirmedError(HASH)} title="Deposit failed" money="in your wallet" />);
  expect(kind()).toBe("unknown");
  expect(text()).not.toMatch(/failed|still in your wallet/);
});

it("a failure is one, in plain words", () => {
  render(<TxStatus of="deposit" busy={false} error={new TradeError("The transaction reverted on chain.", "It changed nothing.", HASH)} title="Deposit failed" />);
  expect(screen.getByRole("alert").textContent).toMatch(/Deposit failed.*The network refused the transaction\. It changed nothing\./);
});

it("what OptimismAction says beside the button is not said twice", () => {
  const { container } = render(<TxStatus of="deposit" busy={false} error={new WalletStopError("gone")} />);
  expect(container.innerHTML).toBe("");
});

const PHASES: TxPhase[] = ["authorize", "sell", "settle"];
const run = (props: object, current?: object) => (
  <RunStatus
    status="running" phases={PHASES} error={null} title="The run stopped" onDismiss={() => {}}
    progress={{ current, completed: [], skipped: [], onStateChange: () => {}, reset: () => {} } as never}
    {...props}
  />
);

it("a run says its step of how many, and when it is the wallet's turn", () => {
  const { rerender } = render(run({}, { phase: "authorize", label: "Signing permission" }));
  expect(text()).toMatch(/^Step 1 of 3/);
  say({ asking: "send" }, "run");
  expect(kind()).toBe("asks");
  expect(text()).toMatch(/^Step 1 of 3Confirm in your walletSigning permission/);
  say({}, "run");
  rerender(run({}, { phase: "sell", label: "Batch 1" }));
  expect(text()).toMatch(/^Step 2 of 3Sell overvalued outcomes.*Keep this page open/);
});

it("a No in a run does not claim that nothing was sent", () => {
  render(run({ status: "failed", error: NO }));
  expect(kind()).toBe("stopped");
  expect(text()).toMatch(/^The run stopped.*Nothing more was sent\. What this run holds is in your trade wallet/);
});

it("the leaderboard signature is named as one", () => {
  say({ asking: "sign" }, "predictions");
  render(run({ status: "idle", isSigning: true }));
  expect(text()).toMatch(/^Sign in your wallet[^]*leaderboard[^]*free and moves no money/);
});
