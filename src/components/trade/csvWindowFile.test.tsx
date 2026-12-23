/** The "Trade with CSV" window when another file, or another account, comes in while something is under way */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const A = "0x00000000000000000000000000000000000000A1";
const B = "0x00000000000000000000000000000000000000b2";
const wallet = vi.hoisted(() => ({ address: "", sign: vi.fn(), send: vi.fn() }));
vi.mock("wagmi", async (real) => ({
  ...(await real<object>()),
  useAccount: () => ({ address: wallet.address, isConnected: true, chainId: 10 }),
}));
vi.mock("@/hooks/useTradeWalletStatus", () => ({
  useTradeWalletStatus: () => ({ account: undefined, tradeExecutor: undefined, canTrade: true }),
}));
vi.mock("@/hooks/useSubmitPredictions", () => ({
  useSubmitPredictions: () => ({ sign: wallet.sign, send: wallet.send }),
  toastSubmitted: vi.fn(),
  toastSubmitFailed: vi.fn(),
}));
vi.mock("./DepositInterface", () => ({ DepositInterface: () => null }));
vi.mock("@/components/predictions/SubmitPredictionsButton", () => ({ SubmitPredictionsButton: () => null }));

import { ContestContext } from "@/components/contest/contestState";
import { TooltipProvider } from "@/components/ui";
import { useCsvTrade } from "@/hooks/useCsvTrade";
import { useRunRequestStore } from "@/stores/runRequestStore";
import { useWalletAccount } from "@/stores/walletHoldStore";
import type { ZcashRow } from "@/types";
import { parseZcashCSV } from "@/utils/csvParser";
import { StrategyDialog } from "./StrategyDialog";

type Run = "idle" | "running" | "failed" | "succeeded";
/** What was traded: the file's first number, and the amount */
const traded = vi.fn();
let setRun: (run: Run) => void;
const parse = (text: string) => parseZcashCSV(text, "zcash");
const progress = { completed: [], skipped: [], onStateChange: () => {}, reset: () => {} };

function Page({ submits = false }: { submits?: boolean }) {
  const [rows, setRows] = useState<ZcashRow[]>([]);
  const [run, set] = useState<Run>("idle");
  setRun = set;
  const csv = useCsvTrade({ storageKey: "zcash-q4", loadedCount: rows.length, parseFn: parse, onDataParsed: setRows });
  return (
    <>
      <p data-testid="account">{useWalletAccount()}</p>
      <StrategyDialog
        open={csv.isOpen}
        onOpenChange={csv.onOpenChange}
        csv={{ ...csv, rows, storageKey: "zcash-q4", filePanel: null }}
        title="Trade with CSV"
        stats={[]}
        howItWorks={null}
        balance={{ value: 100n * 10n ** 18n, decimals: 18 }}
        hasPositions={false}
        minAmount={undefined}
        leaderboardSubmission={submits ? { contest: "zcash-q4", legs: [{ marketId: A, outcomeIndex: 0, prediction: 0.4 }] } : undefined}
        mutation={{
          isPending: run === "running",
          isError: run === "failed",
          isSuccess: run === "succeeded",
          error: run === "failed" ? new Error("Rejected in the wallet.") : null,
          reset: () => set("idle"),
          progress,
        }}
        onSubmit={(amount) => {
          traded(rows[0]?.probability, amount);
          set("running");
        }}
      />
    </>
  );
}
const page = (submits?: boolean) => (
  <TooltipProvider>
    <ContestContext.Provider value={{ finished: false, contestId: "zcash-q4" }}>
      <Page submits={submits} />
    </ContestContext.Provider>
  </TooltipProvider>
);
/** As the Run page hands a file over */
const load = (name: string, probability: number) =>
  act(() => useRunRequestStore.getState().requestRun("zcash-q4", { name, text: `project,probability\nZcash Grants Hub,${probability}\n` }));
const field = () => screen.getByPlaceholderText("0.00") as HTMLInputElement;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const execute = async (amount?: string) => {
  if (amount) fireEvent.change(field(), { target: { value: amount } });
  await settle();
  fireEvent.submit(document.querySelector("form")!);
  await settle();
};
const hide = () => fireEvent.click(screen.getByRole("button", { name: "Hide" }));

beforeEach(() => {
  wallet.address = A;
  // The dialogs' own store of the leaderboard switch: on, as for a first visit
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useRunRequestStore.getState().clearRequest();
});

it("names a newer file after a stopped run, without the old amount, and trades it only with an amount of its own", async () => {
  render(page());
  load("old.csv", 0.4);
  await execute("20");
  expect(traded.mock.calls).toEqual([[0.4, "20"]]);
  hide();
  load("new.csv", 0.7);
  expect(screen.queryByText("new.csv")).toBeNull(); // it waits for the run
  act(() => setRun("failed"));
  await settle();
  await execute(); // at once, with whatever stands in the field
  expect(traded.mock.calls).toEqual([[0.4, "20"]]);
  expect(screen.getByText("The run stopped")).toBeTruthy();
  expect(screen.getByText("new.csv")).toBeTruthy();
  expect(screen.getByText(/not the file that the stopped run traded/)).toBeTruthy();
  expect(field().value).toBe("");
  await execute("5");
  expect(traded.mock.calls).toEqual([[0.4, "20"], [0.7, "5"]]);
});

it("keeps the file and the amount of a stopped run when no other file came in", async () => {
  render(page());
  load("old.csv", 0.4);
  await execute("20");
  act(() => setRun("failed"));
  await settle();
  expect(screen.getByText("old.csv")).toBeTruthy();
  expect(screen.queryByText(/not the file that/)).toBeNull();
  expect(field().value).toBe("20");
  await execute();
  expect(traded.mock.calls).toEqual([[0.4, "20"], [0.4, "20"]]);
});

it("trades nothing when another file came in while the wallet was asked to sign, until it is pressed again", async () => {
  let answer!: (signed: unknown) => void;
  wallet.sign.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  wallet.send.mockResolvedValue({ accepted: 1, ignored: 0 });
  render(page(true));
  load("old.csv", 0.4);
  await execute("20");
  load("new.csv", 0.7);
  expect(screen.getByText("new.csv")).toBeTruthy();
  answer({});
  await settle();
  expect(traded).not.toHaveBeenCalled();
  expect(wallet.send).not.toHaveBeenCalled();
  expect(screen.getByText(/Another file was loaded while your wallet was asking/)).toBeTruthy();
  expect(field().value).toBe("");
  await execute("5");
  answer({});
  await settle();
  expect(traded.mock.calls).toEqual([[0.7, "5"]]);
  expect(wallet.send).toHaveBeenCalledTimes(1);
});

it("still trades after the signature when the same file was loaded again", async () => {
  let answer!: (signed: unknown) => void;
  wallet.sign.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  wallet.send.mockResolvedValue({ accepted: 1, ignored: 0 });
  render(page(true));
  load("old.csv", 0.4);
  await execute("20");
  load("old.csv", 0.4);
  answer({});
  await settle();
  expect(traded.mock.calls).toEqual([[0.4, "20"]]);
});

it("holds on to the account during a hidden run, and lets it go when the run has ended", async () => {
  const { rerender } = render(page());
  const account = () => screen.getByTestId("account").textContent?.toLowerCase();
  load("old.csv", 0.4);
  await execute("20");
  hide();
  wallet.address = B;
  rerender(page());
  expect(account()).toBe(A.toLowerCase());
  act(() => setRun("succeeded"));
  await settle();
  expect(account()).toBe(B.toLowerCase());
});

it("keeps the account of a finished run while its result is on the screen", async () => {
  const { rerender } = render(page());
  load("old.csv", 0.4);
  await execute("20");
  act(() => setRun("succeeded"));
  await settle();
  wallet.address = B;
  rerender(page());
  expect(screen.getByTestId("account").textContent?.toLowerCase()).toBe(A.toLowerCase());
  expect(screen.getByText("Strategy executed")).toBeTruthy();
});
