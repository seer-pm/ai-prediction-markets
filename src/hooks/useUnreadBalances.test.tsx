import { queryClient } from "@/config/queryClient";
import { useTokensBalances } from "@/hooks/useTokensBalances";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const chain = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/on-chain/readContractsInBatch", () => ({ readContractsInBatch: chain.read }));

import { useUnreadBalances } from "./useUnreadBalances";

const WALLET = "0x1";
const Holdings = () => {
  const { data } = useTokensBalances(WALLET, ["0xa", "0xb"]);
  const { isUnread, readAgain } = useUnreadBalances(WALLET);
  return (
    <button onClick={() => void readAgain()}>
      {isUnread ? "not read" : data ? `read ${data.length}` : "reading"}
    </button>
  );
};

afterEach(() => {
  cleanup();
  queryClient.clear();
});

it("tells a failed read, which comes back empty, from an empty wallet", async () => {
  chain.read.mockRejectedValueOnce(new Error("down"));
  render(<QueryClientProvider client={queryClient}><Holdings /></QueryClientProvider>);
  expect(screen.getByText("reading")).toBeTruthy();
  expect(await screen.findByText("not read")).toBeTruthy();
  chain.read.mockResolvedValueOnce([0n, 0n]);
  await act(async () => screen.getByRole("button").click());
  expect(await screen.findByText("read 2")).toBeTruthy();
});
