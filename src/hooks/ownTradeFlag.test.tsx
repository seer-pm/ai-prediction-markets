import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("wagmi", async (real) => ({ ...(await real<object>()), useAccount: () => ({ address: undefined }) }));
vi.mock("@/lib/on-chain/sessionKey", async (real) => ({
  ...(await real<object>()), // withRunLock is the real one here
  withdrawFundSessionKey: vi.fn(),
}));

import { queryClient } from "@/config/queryClient";
import { useOwnTradeStore } from "@/stores/ownTradeStore";
import { useExecuteOriginalityStrategy } from "./useExecuteOriginalityStrategy";
import { useExecuteZcashStrategy } from "./useExecuteZcashStrategy";

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);
const { noteSent } = useOwnTradeStore.getState();

beforeEach(() => {
  queryClient.clear();
  useOwnTradeStore.setState({ at: 0, sent: false });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(queryClient, "refetchQueries").mockResolvedValue();
});

describe("a run that stops before it sent anything is not called a trade", () => {
  it.each([
    ["Round 3", useExecuteOriginalityStrategy],
    ["Zcash", useExecuteZcashStrategy],
  ] as const)("%s, also after an L1, L2 or Octant run that did send", async (_name, useRun) => {
    const { result } = renderHook(() => (useRun as () => { mutate: (p: unknown) => void; isError: boolean })(), { wrapper });
    const stop = async (readRows: () => Promise<never>) => {
      act(() => result.current.mutate({ readRows, tradeExecutor: "0x01", amount: "1" }));
      await waitFor(() => expect(result.current.isError).toBe(true));
    };

    noteSent(); // by the other contest's run: those do not clear it
    await stop(() => Promise.reject(new Error("no current prices")));
    expect(useOwnTradeStore.getState().at).toBe(0);

    act(() => result.current.mutate({ readRows: () => new Promise(() => {}) })); // back to pending
    await waitFor(() => expect(result.current.isError).toBe(false));
    await stop(() => {
      noteSent(); // something of this run itself went out
      return Promise.reject(new Error("stopped"));
    });
    expect(useOwnTradeStore.getState().at).toBeGreaterThan(0);
  });
});
