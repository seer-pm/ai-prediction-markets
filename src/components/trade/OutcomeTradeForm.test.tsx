import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LimitPool } from "@/lib/outcomeTrade/orderBook";

const now = vi.hoisted(() => ({ pool: undefined as unknown, earlier: {} as object }));
vi.mock("@/hooks/useOrderBook", () => ({ useLimitPool: () => ({ data: now.pool }), useEarlierPrices: () => now.earlier }));
vi.mock("@/hooks/useOutcomeTrade", () => ({ useOutcomeQuote: () => ({}), useTradeOutcome: () => ({}) }));
vi.mock("@/hooks/useLimitOrders", () => ({ usePlaceOrder: () => ({ isPending: true }) }));
vi.mock("@/hooks/useTokenBalance", () => ({ useTokenBalance: () => ({ data: { value: 10n ** 21n } }) }));
vi.mock("@/hooks/useTradeWalletStatus", () => ({
  useTradeWalletStatus: () => ({ account: "0x1", tradeExecutor: "0x2", isConnected: true, isCreated: true, canTrade: true }),
}));
vi.mock("./TradeDialog", () => ({ TradeDialog: ({ children }: { children: React.ReactNode }) => <div role="dialog">{children}</div> }));

import { tradeChain } from "@/lib/outcomeTrade/chains";
import { v4PoolKey } from "@/lib/outcomeTrade/pools";
import OutcomeTradeForm from "./OutcomeTradeForm";

const chain = tradeChain(10)!;
const TOKEN = "0xffffffffffffffffffffffffffffffffffffffff" as const;
// The outcome is the pool's second token: shares at 0.5 are tick 6931
const at = (price: number): LimitPool => ({
  key: v4PoolKey(chain, TOKEN, chain.collateral.address), tick: Math.floor(-Math.log(price) / Math.log(1.0001)), price,
});
const form = (
  <OutcomeTradeForm
    picked={{ name: "A grant", seer: { chainId: 10, id: "0x5", outcome: 0 } }}
    market={{ isConditional: false, isSettled: false, outcomes: [{ index: 0, name: "Yes", token: TOKEN }] }}
  />
);
const openLimit = async (side: string, price: string) => {
  const shown = render(form);
  fireEvent.click(screen.getByRole("tab", { name: side }));
  fireEvent.click(screen.getByRole("tab", { name: "Limit" }));
  fireEvent.change(await screen.findByLabelText("Limit price"), { target: { value: price } });
  fireEvent.change(screen.getByLabelText("Shares"), { target: { value: "10" } });
  return shown;
};
const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Place limit order" });

beforeEach(() => {
  now.pool = at(0.5);
  now.earlier = { data: [0.5, 0.49] };
});
afterEach(cleanup);

describe("a limit-order pool that runs dry", () => {
  it("takes neither the open window nor what was typed away, and takes no new order", async () => {
    const { rerender } = await openLimit("Buy", "0.4");
    await waitFor(() => expect(button().disabled).toBe(false));
    fireEvent.click(button());
    await screen.findByRole("dialog");
    now.pool = null;
    rerender(<OutcomeTradeForm {...form.props} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Shares").value).toBe("10");
    expect(screen.getByText(/takes no limit orders right now/)).toBeTruthy();
    expect(button().disabled).toBe(true);
  });

  it("offers no limit orders to someone who was not in the middle of one", () => {
    now.pool = null;
    render(form);
    expect(screen.queryByRole("tab", { name: "Limit" })).toBeNull();
  });
});

describe("the limit price after a sudden move", () => {
  it.each([
    ["Buy", 0.8, [0.5, 0.49], "0.7", "0.9", /The price rose to 0\.8000 from 0\.4900 /, /go down to 0\.4900 or less/],
    ["Sell", 0.02, [0.5, 0.49], "0.3", "0.01", /The price fell to 0\.0200 from 0\.5000 /, /go up to 0\.5000 or more/],
  ] as const)("%s: says what the price was, in the form and the review, and names no price only the move allows", async (side, price, earlier, typed, refused, warning, names) => {
    now.pool = at(price);
    now.earlier = { data: earlier };
    await openLimit(side, refused);
    await screen.findByText(names);
    fireEvent.change(screen.getByLabelText("Limit price"), { target: { value: typed } });
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(screen.getAllByText(warning)).toHaveLength(1);
    fireEvent.click(button());
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toMatch(warning);
  });

  it("is silent when the price stood still, and says when that is not known", async () => {
    const { rerender } = await openLimit("Buy", "0.4");
    expect(screen.queryByText(/The price rose|could not be read/)).toBeNull();
    now.earlier = { isError: true };
    rerender(<OutcomeTradeForm {...form.props} />);
    await screen.findByText(/What the price was earlier today could not be read/);
  });
});
