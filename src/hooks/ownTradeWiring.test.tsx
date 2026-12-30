import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("wagmi", async (real) => ({ ...(await real<object>()), useAccount: () => ({ address: undefined }) }));
vi.mock("@/lib/on-chain/sessionKey", async (real) => ({
  ...(await real<object>()),
  withRunLock: (run: unknown) => run,
  withdrawFundSessionKey: vi.fn(),
}));
// A sell-all first waits until the node has the last sent block: the real one asks a public node,
// which can take longer than `waitFor` does
vi.mock("@/lib/toastify", async (real) => ({ ...(await real<object>()), waitForSentBlock: async () => {} }));

import { queryClient } from "@/config/queryClient";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { ORIGINALITY_ROUND_3 } from "@/utils/originalityRounds";
import { useExecuteOriginalityStrategy } from "./useExecuteOriginalityStrategy";
import { useExecuteZcashStrategy } from "./useExecuteZcashStrategy";
import { useProcessOriginalityPredictions } from "./useProcessOriginalityPredictions";
import { useSellToCollateral } from "./useSellToCollateral";
import { useSellZcashToCollateral } from "./useSellZcashToCollateral";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

beforeEach(() => {
  queryClient.clear();
  useOwnTradeStore.setState({ at: 0, sent: false });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
});
afterEach(() => vi.unstubAllGlobals());

describe("a run that stops marks the prices before it as old only if some of it had gone out", () => {
  const stops = { readRows: () => Promise.reject(new Error("stopped")), tradeExecutor: "0x01", amount: "1" };
  it.each([
    ["Zcash run", useExecuteZcashStrategy, stops],
    ["Round 3 run", useExecuteOriginalityStrategy, stops],
    ["Zcash sell-all", useSellZcashToCollateral, {}],
    ["Round 3 sell-all", useSellToCollateral, {}],
  ] as const)("%s", async (_name, useRun, props) => {
    const { result } = renderHook(() => (useRun as () => { mutate: (p: unknown) => void; isError: boolean })(), { wrapper });
    act(() => result.current.mutate(props));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(useOwnTradeStore.getState().at).toBe(0); // nothing was sent
    useOwnTradeStore.getState().noteSent(); // as toastify does when it sends a batch
    act(() => result.current.mutate(props));
    await waitFor(() => expect(useOwnTradeStore.getState().at).toBeGreaterThan(0));
  });
});

it("a Round 3 run reads its prices past the cache", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url.split("/functions/")[1]);
    return Response.json({ marketsData: {}, markets: [] });
  });
  const { result } = renderHook(() => useProcessOriginalityPredictions([], ORIGINALITY_ROUND_3), { wrapper });
  await act(() => result.current.readRows());
  expect(asked.at(-1)).toBe("get-originality-r3-v3-markets-data?fresh=1");
});
