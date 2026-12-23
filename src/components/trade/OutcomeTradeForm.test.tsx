import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LimitPool } from "@/lib/outcomeTrade/orderBook";

const now = vi.hoisted(() => ({ pool: undefined as unknown, earlier: {} as object, canTrade: true, quote: undefined as unknown }));
vi.mock("@/hooks/useOrderBook", () => ({ useLimitPool: () => ({ data: now.pool }), useEarlierPrices: () => now.earlier }));
vi.mock("@/hooks/useOutcomePrices", () => ({ useOutcomePrices: () => ({ data: { 0: 0.5 } }) }));
vi.mock("@/hooks/useOutcomeTrade", () => ({ useOutcomeQuote: () => ({ data: now.quote }), useTradeOutcome: () => ({}) }));
vi.mock("@/hooks/useLimitOrders", () => ({ usePlaceOrder: () => ({ isPending: true }) }));
vi.mock("@/hooks/useTokenBalance", () => ({ useTokenBalance: () => ({ data: { value: 10n ** 21n } }) }));
vi.mock("@/hooks/useTradeWalletStatus", () => ({
  useTradeWalletStatus: () => ({ account: "0x1", tradeExecutor: "0x2", isConnected: true, isCreated: now.canTrade, canTrade: now.canTrade }),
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

// Loaded when it is first shown, which on a busy computer takes longer than a test may
beforeAll(() => import("./LimitOrderForm"), 60_000);
beforeEach(() => {
  now.pool = at(0.5);
  now.earlier = { data: [0.5, 0.49] };
  [now.canTrade, now.quote] = [true, undefined];
});
afterEach(cleanup);

describe("without a trade wallet that can trade", () => {
  const enter = (label: string) => fireEvent.submit(screen.getByLabelText(label).closest("form")!);

  it.each([[true, 1], [false, 0]])("(can trade: %s) a priced buy has %i buttons, and Enter opens as many reviews", async (canTrade, n) => {
    now.canTrade = canTrade;
    const amount = 10n * 10n ** 18n;
    now.quote = { chain, side: "buy", token: TOKEN, collateral: chain.collateral.address, amountIn: amount, pool: { version: 3 }, out: 2n * amount, minOut: amount, price: 0.5, average: 0.5, impact: 0 };
    render(form);
    fireEvent.click(screen.getByRole("button", { name: `10 ${chain.collateral.symbol}` }));
    await screen.findByText("Worth at most, if right", undefined, { timeout: 3000 });
    expect(screen.queryAllByRole("button", { name: "Buy Yes" })).toHaveLength(n);
    enter("You pay");
    if (n) await screen.findByRole("dialog");
    else await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.queryAllByRole("dialog")).toHaveLength(n);
  });

  it("takes no limit order either, by button or by Enter", async () => {
    now.canTrade = false;
    await openLimit("Buy", "0.4");
    expect(screen.queryByRole("button", { name: "Place limit order" })).toBeNull();
    enter("Shares");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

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

  it("is silent when the price stood still", async () => {
    await openLimit("Buy", "0.4");
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(screen.queryByText(/The price rose|could not be compared/)).toBeNull();
  });

  it.each([
    ["Buy", "refused", { isError: true }, 0.8, "0.9", "0.7", /go below the price there is now/, /go down to 0\.4900 or less/, /The price rose to 0\.8000 from 0\.4900/],
    ["Sell", "hanging", {}, 0.02, "0.01", "0.3", /go above the price there is now/, /go up to 0\.5000 or more/, /The price fell to 0\.0200 from 0\.5000/],
  ] as const)("%s, the earlier prices %s: names no price, says so in the form and the review, and takes a late answer", async (side, _how, earlier, price, refused, typed, unnamed, named, moved) => {
    const UNCOMPARED = /could not be compared with what it was earlier today/;
    now.pool = at(price);
    now.earlier = earlier;
    const { rerender } = await openLimit(side, refused);
    expect((await screen.findByText(unnamed)).textContent).not.toMatch(/\d/);
    await screen.findByText(UNCOMPARED, undefined, { timeout: 3000 });
    // They come in with the refused price still typed: the message now names one from before the move
    now.earlier = { data: [0.5, 0.49] };
    rerender(<OutcomeTradeForm {...form.props} />);
    await screen.findByText(named);
    expect(screen.queryByText(UNCOMPARED)).toBeNull();
    now.earlier = earlier;
    rerender(<OutcomeTradeForm {...form.props} />);
    fireEvent.change(screen.getByLabelText("Limit price"), { target: { value: typed } });
    await waitFor(() => expect(button().disabled).toBe(false));
    await screen.findByText(UNCOMPARED, undefined, { timeout: 3000 });
    fireEvent.click(button());
    expect((await screen.findByRole("dialog")).textContent).toMatch(UNCOMPARED);
    // And with the review open
    now.earlier = { data: [0.5, 0.49] };
    rerender(<OutcomeTradeForm {...form.props} />);
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toMatch(moved));
    expect(screen.queryByText(UNCOMPARED)).toBeNull();
  });

  it("names the pool's own price as soon as the earlier ones agree with it", async () => {
    now.earlier = {};
    const { rerender } = await openLimit("Buy", "0.9");
    await screen.findByText(/go below the price there is now/);
    now.earlier = { data: [0.5, 0.5] };
    rerender(<OutcomeTradeForm {...form.props} />);
    await screen.findByText(/go down to 0\.4\d+ or less/);
  });
});
