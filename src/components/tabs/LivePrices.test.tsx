/**
 * What a live contest's panel does with its prices, on its real hooks and dialog: only the wallet,
 * the balances and the network are stand-ins.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wallet = vi.hoisted(() => ({
  account: "0x00000000000000000000000000000000000000a1",
  executor: "0x00000000000000000000000000000000000000e1",
  run: vi.fn(),
}));
vi.mock("wagmi", async (real) => ({ ...(await real<object>()), useAccount: () => ({ address: wallet.account, isConnected: true, chainId: 10 }) }));
vi.mock("@/hooks/useTradeWalletStatus", () => ({
  useTradeWalletStatus: () => ({
    account: wallet.account,
    tradeExecutor: wallet.executor,
    canTrade: true,
    isCreated: true,
    isUseOldWallet: false,
  }),
}));
vi.mock("@/hooks/useCheckTradeExecutorCreated", () => ({
  useCheckTradeExecutorCreated: () => ({ data: { predictedAddress: wallet.executor, isCreated: true } }),
}));
vi.mock("@/hooks/useTokensBalances", () => ({
  useTokensBalances: (_a: unknown, tokens?: string[]) => ({ data: (tokens ?? []).map(() => 5n * 10n ** 18n), isLoading: false }),
  readBalancesForRun: async (_a: unknown, markets: { wrappedTokens: string[] }[]) =>
    Object.fromEntries(markets.flatMap((market) => market.wrappedTokens.map((token) => [token, 7n * 10n ** 18n]))),
}));
vi.mock("@/hooks/useTokenBalance", () => ({
  useTokenBalance: () => ({ data: { value: 100n * 10n ** 18n, decimals: 18 }, isLoading: false }),
}));
const idle = { isError: false, error: null, isPending: false, isSuccess: false, reset: () => {}, progress: { completed: [], skipped: [], reset: () => {}, onStateChange: () => {} } };
vi.mock("@/hooks/useExecuteZcashStrategy", () => ({ useExecuteZcashStrategy: () => ({ ...idle, mutate: wallet.run }) }));
vi.mock("@/components/contest/ContestVolumeRefresh", () => ({ ContestVolumeRefresh: () => null }));
vi.mock("@/components/predictions/SubmitPredictionsButton", () => ({ SubmitPredictionsButton: () => null }));
vi.mock("@/hooks/useSubmitPredictions", () => ({ useSubmitPredictions: () => ({ sign: vi.fn(), send: vi.fn() }) }));
vi.mock("@/components/trade/DepositInterface", () => ({ DepositInterface: () => null }));

import { ContestContext } from "@/components/contest/contestState";
import { TooltipProvider } from "@/components/ui";
import { queryClient } from "@/config/queryClient";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { tickToTokenPrices } from "@/utils/common";
import { refreshAfterOwnTrade } from "@/utils/freshData";
import { ZCASH_ROUNDS } from "@/utils/zcashRounds";
import type { ZcashTableData } from "@/types";
import { ZcashQ4Markets } from "./ZcashMarkets";

const [PROPOSAL] = ZCASH_ROUNDS["zcash-q4"].markets;
const YES = "0x0000000000000000000000000000000000000001";
const NO = "0x0000000000000000000000000000000000000002";
const SUSDS = "0x00000000000000000000000000000000000000ff";
const KEY = ["fetchZcashMarketsData", "zcash-q4"];

/** The function's answer with YES at `price` (and NO at the rest) */
const answer = (price: number, age?: number) => {
  const pool = (token: string, p: number) => {
    const tick = Math.round(Math.log(p) / Math.log(1.0001));
    return {
      liquidity: String(10n ** 21n), tick: String(tick), feeTier: "500", token0: token, token1: SUSDS,
      ticks: [{ tickIdx: "-60000", liquidityNet: "0" }, { tickIdx: "60000", liquidityNet: "0" }],
      price: tickToTokenPrices(tick)[0],
    };
  };
  const [yesPool, noPool] = [pool(YES, price), pool(NO, 1 - price)];
  const body = {
    marketsData: { [PROPOSAL.title]: { id: PROPOSAL.address, yesPrice: yesPool.price, yesPool, noPrice: noPool.price, noPool } },
    markets: [{ id: PROPOSAL.address, wrappedTokens: [YES, NO, "0x03"], collateralToken: SUSDS, marketStatus: "open" }],
    pricesBehindMs: 0,
  };
  return new Response(JSON.stringify(body), { headers: age ? { age: String(age) } : {} });
};

let reply: (url: string) => Promise<Response>;
const asked: string[] = [];

const open = async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ContestContext.Provider value={{ finished: false, contestId: "zcash-q4", csv: { isOpen: true, setOpen() {}, report() {} } }}>
          <ZcashQ4Markets />
        </ContestContext.Provider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "Execute strategy" }).getAttribute("aria-disabled")).not.toBe("true"));
};
const refresh = () => act(() => queryClient.refetchQueries({ queryKey: KEY }));
const dialog = () => screen.queryByRole("dialog", { name: "Trade with CSV" });

beforeEach(() => {
  queryClient.clear();
  window.localStorage.clear();
  useOwnTradeStore.setState({ at: 0 });
  asked.length = 0;
  wallet.run.mockReset();
  window.localStorage.setItem(ZCASH_ROUNDS["zcash-q4"].storageKey, JSON.stringify([{ project: PROPOSAL.title, probability: 0.6 }]));
  reply = async () => answer(0.5);
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    asked.push(new URL(url).search);
    return reply(url);
  }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a refresh that fails", () => {
  it("leaves the trade window the same one even when the old figures are gone: a trade under way in it goes on", async () => {
    await open();
    const before = dialog();
    reply = async () => { throw new TypeError("Failed to fetch"); };
    await act(() => queryClient.resetQueries({ queryKey: KEY }));
    await screen.findByText("Market data could not be loaded", undefined, { timeout: 10_000 });
    expect(dialog()).toBe(before);
  }, 15_000);

  it("keeps the panel and the open trade dialog, and says the prices could not be refreshed", async () => {
    await open();
    reply = async () => { throw new TypeError("Failed to fetch"); };
    await refresh();
    await waitFor(() => expect(dialog()?.textContent).toMatch(/The prices could not be refreshed/));
    expect(screen.queryByText("Market data could not be loaded")).toBeNull();
  });

  it("after the user's own trade says they are from before it, until Try again gets new ones", async () => {
    await open();
    await new Promise((resolve) => setTimeout(resolve, 5));
    useOwnTradeStore.getState().mark();
    reply = async () => { throw new TypeError("Failed to fetch"); };
    await refresh();
    await waitFor(() =>
      expect(dialog()?.textContent).toMatch(/These prices are from before your last trade.*could not be refreshed/),
    );
    reply = async () => answer(0.6);
    fireEvent.click(screen.getAllByRole("button", { name: "Try again", hidden: true }).at(-1)!);
    await waitFor(() => expect(dialog()?.textContent).not.toMatch(/from before your last trade/));
    expect(asked.at(-1)).toBe("?round=zcash-q4&fresh=1");
  });

  it("still replaces the panel with the error when there are no prices at all", async () => {
    reply = async () => { throw new TypeError("Failed to fetch"); };
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider><ZcashQ4Markets /></TooltipProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Market data could not be loaded")).toBeTruthy();
  });
});

it("an answer that is fresh but still from before the user's own trade is said to be so", async () => {
  await open();
  vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
  act(() => refreshAfterOwnTrade("fetchZcashMarketsData"));
  expect(dialog()?.textContent).toMatch(/from before your last trade.*newer ones have not come in yet/);
});

it("a run sizes its trades on prices and balances read when it starts, not on the page's", async () => {
  reply = async () => answer(0.5, 300);
  await open();
  fireEvent.change(dialog()!.querySelector("input")!, { target: { value: "20" } });
  fireEvent.click(screen.getByRole("switch")); // no leaderboard signature
  fireEvent.click(screen.getByRole("button", { name: "Execute strategy" }));
  await waitFor(() => expect(wallet.run).toHaveBeenCalledTimes(1));
  // Meanwhile YES went from 0.50 to 0.70, past the user's 0.60: buying on would be the wrong way
  reply = async () => answer(0.7);
  const { readRows } = wallet.run.mock.calls[0][0] as { readRows: () => Promise<ZcashTableData[]> };
  const [row] = await act(readRows);
  expect(asked.at(-1)).toBe("?round=zcash-q4&fresh=1");
  expect(row.yesPrice).toBeCloseTo(0.7, 3);
  expect(row.yesDifference).toBeCloseTo(-0.1, 3);
  expect(row.noDifference).toBeGreaterThan(0);
  expect(row.yesBalance).toBe(7n * 10n ** 18n); // the page still says 5
  // …and with none to be had there is nothing to size: the run stops before it signs anything
  vi.useFakeTimers();
  reply = async () => { throw new TypeError("Failed to fetch"); };
  const stopped = expect(readRows()).rejects.toThrow(/could not be read. Nothing was traded/);
  await vi.advanceTimersByTimeAsync(60_000);
  await stopped;
  vi.useRealTimers();
});
