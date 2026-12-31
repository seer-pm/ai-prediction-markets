import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ readOrders: vi.fn(), readOutcomeNames: vi.fn(), readTokenNames: vi.fn(), readLimitPool: vi.fn() }));
vi.mock("@/lib/outcomeTrade/orderBook", () => reads);
vi.mock("@/lib/outcomeTrade/market", () => ({ readEarlierPrices: vi.fn() }));
vi.mock("@/hooks/useTradeWalletStatus", () => ({
  useTradeWalletStatus: () => ({ account: "0x1", tradeExecutor: "0x2", isCreated: true }),
}));
vi.mock("@/hooks/useLimitOrders", () => ({ useTakeBack: () => ({}) }));
vi.mock("./TradeDialog", () => ({ TradeDialog: () => null }));

import { tradeChain } from "@/lib/outcomeTrade/chains";
import { v4PoolKey } from "@/lib/outcomeTrade/pools";
import { LimitOrders } from "./LimitOrders";
import { LimitOrdersNotice } from "./LimitOrdersNotice";

const chain = tradeChain(10)!;
const TOKEN = "0xffffffffffffffffffffffffffffffffffffffff";
const placed = { chainId: 10, id: 3n, key: v4PoolKey(chain, TOKEN, chain.collateral.address), tick: 7080, zeroForOne: true, isFilled: false, liquidity: 10n ** 20n };
const rows = [{ name: "A grant", seer: { chainId: 10, id: "0x5" } }];

let client: QueryClient;
const show = (what: React.ReactNode) => render(<QueryClientProvider client={client}>{what}</QueryClientProvider>);

beforeEach(() => {
  client = new QueryClient();
  reads.readOrders.mockReset();
  reads.readOutcomeNames.mockResolvedValue({ [TOKEN]: { outcome: "Yes", market: "A grant" } });
  reads.readTokenNames.mockResolvedValue({ [TOKEN]: { outcome: "YES token" } });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe("limit orders that could not be read", () => {
  const UNREAD = /Your limit orders could not be read/;

  it("are said to be, in the card and where the trade wallet is emptied, and are read again by themselves", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    reads.readOrders.mockRejectedValue(new Error("no"));
    show(<><LimitOrders rows={rows} /><LimitOrdersNotice what="withdrawn" /></>);
    await waitFor(() => expect(screen.getAllByText(UNREAD)).toHaveLength(2), { timeout: 5000 });
    let answer: (orders: unknown) => void = () => {};
    reads.readOrders.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const asked = reads.readOrders.mock.calls.length;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(reads.readOrders.mock.calls.length).toBe(asked + 1);
    expect(screen.getAllByText(UNREAD)).toHaveLength(2); // still, while it is asked again
    answer([placed]);
    await screen.findByText("1 limit order not included");
    await screen.findByText(/^Buy .* Yes at/);
    expect(screen.queryByText(UNREAD)).toBeNull();
  });

  it("an old 'none' does not stand when the newest read failed", async () => {
    reads.readOrders.mockResolvedValueOnce([]);
    const { container } = show(<LimitOrders rows={rows} />);
    await waitFor(() => expect(client.getQueryState(["outcomeTrade", "orders", "0x2"])?.status).toBe("success"));
    expect(container.textContent).toBe("");
    reads.readOrders.mockRejectedValue(new Error("no"));
    await client.invalidateQueries({ queryKey: ["outcomeTrade", "orders"] });
    await screen.findByText(UNREAD);
  });
});

describe("limit orders that take long to read", () => {
  const LOOKING = /Still looking for your limit orders/;
  const card = () => document.querySelector(".dp-one-note")?.textContent ?? undefined;
  /** The next read, answered when the test says so */
  const hold = () => {
    let answer: (orders: unknown) => void = () => {};
    reads.readOrders.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    return (orders: unknown) => act(async () => answer(orders));
  };
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  beforeEach(() => void vi.useFakeTimers());

  it("are said to be looked for: at once in an open window, soon in the card, and a late answer takes its place", async () => {
    const answer = hold();
    show(<><LimitOrders rows={rows} /><LimitOrdersNotice what="withdrawn" /></>);
    await wait(100);
    expect(screen.getAllByText(LOOKING)).toHaveLength(1); // the window's
    expect(card()).toBeUndefined();
    await wait(3000);
    expect(card()).toMatch(LOOKING);
    await wait(60_000);
    expect(card()).toMatch(LOOKING);
    await answer([placed]);
    await wait(100);
    expect(screen.getByText("1 limit order not included")).toBeTruthy();
    expect(screen.queryByText(LOOKING)).toBeNull();
  });

  it("count as unread once it hangs, and the next try finds them", async () => {
    hold();
    show(<><LimitOrders rows={rows} /><LimitOrdersNotice what="withdrawn" /></>);
    await wait(121_000);
    expect(screen.getAllByText(/Your limit orders could not be read/)).toHaveLength(2);
    expect(screen.queryByText(LOOKING)).toBeNull();
    expect(reads.readOrders).toHaveBeenCalledTimes(1);
    reads.readOrders.mockResolvedValue([placed]);
    await wait(31_000);
    expect(screen.getByText("1 limit order not included")).toBeTruthy();
  });

  it("an old 'none' is no answer while a newer read hangs, and a quick one is not remarked on", async () => {
    reads.readOrders.mockResolvedValueOnce([]);
    show(<><LimitOrders rows={rows} /><LimitOrdersNotice what="withdrawn" /></>);
    await wait(100);
    const answer = hold();
    void client.invalidateQueries({ queryKey: ["outcomeTrade", "orders"] });
    await wait(1000);
    expect(screen.queryByText(LOOKING)).toBeNull();
    await wait(2500);
    expect(screen.getAllByText(LOOKING)).toHaveLength(2);
    await answer([]);
    await wait(100);
    expect(screen.queryByText(LOOKING)).toBeNull();
  });

  it("without a network they are still being looked for, not none", async () => {
    onlineManager.setOnline(false);
    try {
      show(<LimitOrders rows={rows} />);
      await wait(3100);
      expect(card()).toMatch(LOOKING);
    } finally {
      onlineManager.setOnline(true);
    }
  });
});

describe("a page without figures", () => {
  it("lists every order by its token's own name, to cancel it there", async () => {
    reads.readOrders.mockResolvedValue([placed]);
    show(<LimitOrders rows={[]} />);
    await screen.findByText(/^Buy .* YES token at/);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.queryByText(/in other contests/)).toBeNull();
  });
});
