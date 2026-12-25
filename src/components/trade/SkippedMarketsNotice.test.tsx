import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("wagmi", async (real) => ({
  ...(await real<object>()),
  useAccount: () => ({ address: undefined, isConnected: true, chainId: 10 }),
}));
vi.mock("@/hooks/useTradeWalletStatus", () => ({
  useTradeWalletStatus: () => ({ account: undefined, tradeExecutor: undefined }),
}));
vi.mock("@/hooks/useSubmitPredictions", () => ({
  useSubmitPredictions: () => ({ sign: vi.fn(), send: vi.fn() }),
  toastSubmitted: vi.fn(),
  toastSubmitFailed: vi.fn(),
}));
vi.mock("./DepositInterface", () => ({ DepositInterface: () => null }));

import { TooltipProvider } from "@/components/ui";
import { SkippedMarketsNotice } from "./SkippedMarketsNotice";
import { StrategyDialog } from "./StrategyDialog";

const RETRY = "Run the strategy again to retry them.";

describe("SkippedMarketsNotice", () => {
  afterEach(cleanup);

  it("names every market that was not traded", () => {
    render(<SkippedMarketsNotice markets={["VIZOR", "NOZY", "ZecHub Bounty"]} retry={RETRY} />);
    expect(screen.getByText("3 markets were not traded")).toBeTruthy();
    for (const name of ["VIZOR", "NOZY", "ZecHub Bounty"]) expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getByText(RETRY)).toBeTruthy();
  });

  it("names the markets held back apart from those whose prices failed, and counts both", () => {
    render(<SkippedMarketsNotice markets={["VIZOR"]} heldBack={["NOZY"]} retry={RETRY} />);
    expect(screen.getByText("2 markets were not traded")).toBeTruthy();
    const [failed, held] = screen.getAllByRole("list");
    expect(failed.textContent).toBe("VIZOR");
    expect(held.textContent).toBe("NOZY");
    expect(held.previousElementSibling?.textContent).toMatch(/stayed within your number/);
  });

  it("does not blame the network for a market held back", () => {
    render(<SkippedMarketsNotice markets={[]} heldBack={["NOZY"]} retry={RETRY} />);
    expect(screen.getByText("1 market was not traded")).toBeTruthy();
    expect(screen.queryByText(/could not be fetched/)).toBeNull();
  });

  it("says that only sales were made, with nothing to retry", () => {
    render(<SkippedMarketsNotice markets={[]} salesOnly retry={RETRY} />);
    expect(screen.getByText("Only sales were made")).toBeTruthy();
    expect(screen.getByText(/that went through/)).toBeTruthy();
    expect(screen.queryByText(RETRY)).toBeNull();
  });

  it.each([
    ["whose prices failed", { markets: ["VIZOR"] }, /could not be fetched/],
    ["held back", { markets: [], heldBack: ["VIZOR"] }, /stayed within your number/],
  ])("says that only sales were made, beside a market %s, without calling it done", (_, left, why) => {
    const { container } = render(<SkippedMarketsNotice {...left} salesOnly retry={RETRY} />);
    expect(screen.getByText("1 market was not traded")).toBeTruthy();
    expect(container.textContent).toMatch(/that went through\. Nothing was traded after it, so the amount you entered was not used\./);
    expect(screen.getByText(why)).toBeTruthy();
    expect(screen.getByText("VIZOR")).toBeTruthy();
    expect(screen.getByText(RETRY)).toBeTruthy();
    expect(screen.queryByText(/no market had a trade left/)).toBeNull();
  });

  it("says that a position is more than its market can buy, without blaming the network or sending the person round again", () => {
    const { container } = render(<SkippedMarketsNotice markets={[]} tooLarge={["argotorg/solidity (DOWN)"]} whileUnsold="One more way." retry={RETRY} />);
    expect(screen.getByText("1 position was not sold")).toBeTruthy();
    expect(screen.getByText("argotorg/solidity (DOWN)")).toBeTruthy();
    expect(container.textContent).toMatch(/You hold more of this than the market can buy right now, so it was not sold\. Still in your trade wallet:/);
    expect(container.textContent).toMatch(/Selling again right away changes nothing\. .*redeem what it pays\. One more way\./);
    expect(container.textContent).not.toMatch(/network|could not be fetched/);
    expect(screen.queryByText(RETRY)).toBeNull();
  });

  it("keeps positions that are too large apart from prices that failed and sales that were left out", () => {
    const { container } = render(
      <SkippedMarketsNotice markets={["VIZOR"]} tooLarge={["NOZY (YES)", "Zebra (NO)"]} prunedCalls={1} notSold={["ZecHub (NO)"]} retry={RETRY} />,
    );
    expect(screen.getByText("Not everything was sold")).toBeTruthy();
    const [failed, large] = screen.getAllByRole("list");
    expect(failed.textContent).toBe("VIZOR");
    expect(large.textContent).toBe("NOZY (YES)Zebra (NO)");
    // "Run it again" stands with what it helps, before the part that it does not help
    expect(container.textContent!.indexOf(RETRY)).toBeLessThan(container.textContent!.indexOf("You hold more of these"));
  });

  it("counts every unsold position in the title", () => {
    render(<SkippedMarketsNotice markets={[]} tooLarge={["NOZY (YES)"]} prunedCalls={1} notSold={["ZecHub (NO)"]} retry={RETRY} />);
    expect(screen.getByText("2 positions were not sold")).toBeTruthy();
  });

  it("reports calls taken out of a batch", () => {
    render(<SkippedMarketsNotice markets={[]} prunedCalls={2} retry={RETRY} />);
    expect(screen.getByText("2 calls were left out")).toBeTruthy();
    expect(screen.getByText(/would have failed, so they were left out/)).toBeTruthy();
  });

  it("names the positions whose sale was left out, and counts only the other calls beside them", () => {
    render(<SkippedMarketsNotice markets={[]} prunedCalls={3} notSold={["VIZOR (YES)", "NOZY (NO)"]} retry={RETRY} />);
    expect(screen.getByText("2 positions were not sold")).toBeTruthy();
    expect(screen.getByText(/still in your trade wallet: VIZOR \(YES\), NOZY \(NO\)\./)).toBeTruthy();
    expect(screen.getByText(/1 other call would have failed, so it was left out/)).toBeTruthy();
    expect(screen.getByText(RETRY)).toBeTruthy();
  });

  it("says nothing when the run left nothing out", () => {
    const { container } = render(<SkippedMarketsNotice markets={[]} prunedCalls={0} retry={RETRY} />);
    expect(container.textContent).toBe("");
  });

  it("shows under the result once the strategy has run", () => {
    render(
      <TooltipProvider>
        <StrategyDialog
          open
          onOpenChange={() => {}}
          title="Start trading"
          stats={[]}
          howItWorks={null}
          balance={{ value: 10n ** 18n, decimals: 18 }}
          hasPositions
          minAmount={undefined}
          mutation={{
            isPending: false,
            isError: false,
            isSuccess: true,
            error: null,
            reset: () => {},
            progress: { completed: [], skipped: [], onStateChange: () => {}, reset: () => {} },
          }}
          onSubmit={() => {}}
          runNotice={<SkippedMarketsNotice markets={["VIZOR"]} retry={RETRY} />}
        />
      </TooltipProvider>,
    );
    expect(screen.getByText("Strategy executed")).toBeTruthy();
    expect(screen.getByText("1 market was not traded")).toBeTruthy();
    // Never that every position is now where it should be: the notice below may say otherwise
    expect(screen.getByText(/^This run's trades are on chain\./)).toBeTruthy();
  });
});
