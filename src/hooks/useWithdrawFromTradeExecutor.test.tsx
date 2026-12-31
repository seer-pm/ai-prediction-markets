/** A withdrawal and the lock that every trade takes: held while it can still go through, and no longer */
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Account = { status: string };
const wallet = vi.hoisted(() => ({
  asked: [] as { resolve: (hash: string) => void; reject: (error: Error) => void }[],
  watchers: new Set<(account: { status: string }) => void>(),
  mined: [] as (() => void)[],
}));
vi.mock("@/utils/onOptimism", () => ({
  writeContract: () => () => new Promise((resolve, reject) => wallet.asked.push({ resolve, reject })),
}));
vi.mock("@wagmi/core", async (real) => ({
  ...(await real<object>()),
  watchAccount: (_: unknown, { onChange }: { onChange: (account: Account) => void }) => {
    wallet.watchers.add(onChange);
    return () => wallet.watchers.delete(onChange);
  },
}));
// Sent, then mined when the test says so
vi.mock("@/lib/toastify", () => ({
  toastifyTx: async (send: () => Promise<string>) => {
    try {
      await send();
    } catch (error) {
      return { status: false, error };
    }
    await new Promise<void>((resolve) => wallet.mined.push(resolve));
    return { status: true, receipt: {} };
  },
}));

import { withRunLock } from "@/lib/on-chain/sessionKey";
import { useWithdrawFromTradeExecutor } from "./useWithdrawFromTradeExecutor";

const REFUSED = "Another trade is already running";
const at = (n: number) => `0x${String(n).padStart(40, "0")}` as const;
const props = { account: at(1), tradeExecutor: at(2), tokens: [at(3)], amounts: [1n] };
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));
/** One press of Withdraw, in a window of its own: what became of it, once something has */
const withdraw = async () => {
  const { result } = renderHook(() => useWithdrawFromTradeExecutor(), { wrapper });
  const outcome: { is: string } = { is: "waiting" };
  act(() => {
    result.current.mutateAsync(props).then(() => (outcome.is = "done"), (error: Error) => (outcome.is = error.message));
  });
  await settle();
  return outcome;
};
const change = async (status: string) => {
  for (const tell of [...wallet.watchers]) tell({ status });
  await settle();
};
const trade = () => withRunLock(async () => "traded")();

beforeEach(() => {
  const held = new Set<string>();
  const request = async (name: string, _: object, run: (lock: object | null) => unknown) => {
    if (held.has(name)) return run(null);
    held.add(name);
    try {
      return await run({ name });
    } finally {
      held.delete(name);
    }
  };
  vi.stubGlobal("navigator", { ...navigator, locks: { request } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  wallet.asked = [];
  wallet.mined = [];
  wallet.watchers.clear();
});

it("lets the next withdrawal and trade through when the wallet dropped out without an answer", async () => {
  const first = await withdraw();
  await change("disconnected");
  await expect(trade()).resolves.toBe("traded");
  const second = await withdraw();
  expect([first.is, second.is, wallet.asked.length]).toEqual(["waiting", "waiting", 2]);
  wallet.asked[1].resolve("0xhash");
  await settle();
  wallet.mined[0]();
  await settle();
  expect(second.is).toBe("done");
});

it("keeps trades out while the wallet decides, also when it only reconnects", async () => {
  await withdraw();
  await expect(trade()).rejects.toThrow(REFUSED);
  await change("reconnecting");
  await change("connected");
  await expect(trade()).rejects.toThrow(REFUSED);
});

it("keeps trades out until a sent withdrawal is mined, also when the wallet drops out", async () => {
  const sent = await withdraw();
  wallet.asked[0].resolve("0xhash");
  await settle();
  await change("disconnected");
  await expect(trade()).rejects.toThrow(REFUSED);
  wallet.mined[0]();
  await settle();
  expect(sent.is).toBe("done");
  await expect(trade()).resolves.toBe("traded");
});

it("is refused during a trade, and asks the wallet nothing", async () => {
  let end!: () => void;
  const running = withRunLock(() => new Promise<void>((resolve) => (end = resolve)))();
  const refused = await withdraw();
  expect(refused.is).toContain(REFUSED);
  expect(wallet.asked).toHaveLength(0);
  end();
  await running;
});

it("says why when the wallet refuses, and lets go", async () => {
  const refused = await withdraw();
  wallet.asked[0].reject(new Error("Rejected in the wallet."));
  await settle();
  expect(refused.is).toBe("Rejected in the wallet.");
  expect(wallet.watchers.size).toBe(0);
  await expect(trade()).resolves.toBe("traded");
});
