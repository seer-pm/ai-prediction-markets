import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketResult } from "@/lib/outcomeTrade/result";
import type { PickedOutcome } from "@/components/trade/OutcomeTrade";
import fixture from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepRaw } from "./live/sources";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});
const env = vi.hoisted(() => ({ data: null as unknown, error: null as Error | null }));
const chain = vi.hoisted(() => ({ result: null as unknown, isError: false }));
const contests = vi.hoisted(() => ({ open: false }));
vi.mock("./useDeepEnv", () => ({ useDeepEnvData: () => env }));
vi.mock("@/hooks/useMarketResult", () => ({
  useMarketResult: () => ({ data: chain.isError ? undefined : chain.result, isError: chain.isError, refetch: vi.fn() }),
}));
vi.mock("@/components/ReadinessRail", () => ({ ReadinessRail: () => null }));
vi.mock("@/components/trade/LimitOrders", () => ({ LimitOrders: () => null }));
vi.mock("@/components/trade/CardWallet", () => ({ CardWallet: () => null }));
vi.mock("@/hooks/useTradeMarket", () => ({
  useTradeMarket: () => ({ data: { isConditional: false, isSettled: false, outcomes: [] }, isLoading: false }),
}));
vi.mock("@/components/trade/OutcomeTrade", () => ({
  OutcomeTrade: ({ picked }: { picked: PickedOutcome }) => <i data-testid="box">{picked.name}</i>,
}));
vi.mock("@/utils/contests", async (original) => {
  const real = await original<typeof import("@/utils/contests")>();
  // Zcash Grants Round 2 as it was before it closed, where a test asks for it
  return { ...real, get DEEP_CONTESTS() {
    return real.DEEP_CONTESTS.map((c) => (c.id === "zcash-q4" && contests.open ? { ...c, finished: false } : c));
  } };
});

import { ItemPage } from "./ItemPage";

// The fixture holds a few proposals only: one of them stands in for LeoDex
const raw = JSON.parse(JSON.stringify(fixture).replaceAll("Zebra 6.2.0 High Severity Remote DoS (CVE-2026-104423)", "LeoDex")) as DeepRaw;

const navigate = vi.fn();
const open = async (contestId: string, slug: string, heading?: string) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ItemPage contestId={contestId} slug={slug} active navigate={navigate} />
    </QueryClientProvider>,
  );
  if (heading) await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(heading));
};
const price = () => screen.getByRole("region", { name: "Price" }).textContent;

beforeEach(() => {
  env.data = buildDeepLive(raw);
  env.error = null;
  chain.result = null as MarketResult;
  chain.isError = false;
  contests.open = false;
  navigate.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("an item's page", () => {
  it("a repository of the live contest: its live price, both sides, and the way to trade it", async () => {
    await open("round3", "supranational-blst", "supranational/blst");
    expect(document.title).toBe("supranational/blst · Round 3 · Originality · Deep by Seer");
    expect(price()).toMatch(/What traders expect\d+\.\d% its own work/);
    expect(screen.getByText("Mostly its own work")).toBeTruthy();
    expect(screen.getByText("Leans on other projects")).toBeTruthy();
    expect(screen.getByText("What it builds on")).toBeTruthy();
    // Nested markets: no Buy/Sell box here, the contest page trades them
    expect(screen.queryByTestId("box")).toBeNull();
    expect(screen.getByText("Trade this contest →").getAttribute("href")).toBe("/contests/round3");
    expect(screen.queryByText("Asked for")).toBeNull();
    expect(screen.queryByText("Voting in this round?")).toBeNull();
  });

  it("a proposal after its contest ended: the decision, no voting, no trading, not yet redeemable", async () => {
    await open("zcash-q4", "leodex", "LeoDex");
    expect(screen.getByText("Ended")).toBeTruthy();
    expect(screen.getByText("Closed 29 December, 20:00 UTC")).toBeTruthy();
    expect(screen.getByText("Coinholders approved it")).toBeTruthy();
    expect(screen.getByText("Where the $40,000 goes")).toBeTruthy();
    expect(screen.queryByText("What could change voters' minds")).toBeNull();
    expect(screen.queryByText("How to vote ↗")).toBeNull();
    expect(screen.queryByTestId("box")).toBeNull();
    expect(price()).toMatch(/^Last price.*chance of approval.*once the result is in\./);
    expect(screen.queryByText("Redeem your positions →")).toBeNull();
  });

  it.each([[1, "Approved"], [0, "Not approved"], ["invalid", "Invalid"]])("a market that paid out %s: its result takes the price's place", async (result, word) => {
    chain.result = result;
    await open("zcash-q4", "leodex", "LeoDex");
    expect(price()).toContain(`Result${word}Winning tokens redeem for sUSDS.`);
    expect(price()).not.toContain("%");
    expect(screen.getByText("Redeem your positions →").getAttribute("href")).toBe("/run?id=zcash-q4");
  });

  it("a result that could not be read is not called missing", async () => {
    chain.isError = true;
    await open("zcash-q4", "leodex", "LeoDex");
    expect(price()).toContain("The result could not be read. Try again");
  });

  it("a proposal while voting is open: how to vote, and the contest page's own Buy/Sell box", async () => {
    contests.open = true;
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: new Date("2026-12-29T19:59:45Z") });
    await open("zcash-q4", "leodex", "LeoDex");
    expect(screen.getByText("Voting open")).toBeTruthy();
    expect(screen.getByText("Closes 29 December, 20:00 UTC")).toBeTruthy();
    expect(screen.getByText("How to vote ↗").getAttribute("href")).toBe("https://zecblock.com/governance");
    // The file already holds the outcome; an open vote must not show one
    expect(screen.queryByText("Coinholders approved it")).toBeNull();
    expect((await screen.findByTestId("box")).textContent).toBe("LeoDex");
    expect(price()).toContain("chance it's approved");
    // The closing time comes while the page is open
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByText("Voting closed")).toBeTruthy();
    expect(screen.queryByText("How to vote ↗")).toBeNull();
  });

  it("prices that are still coming, and prices that could not be read: the text stands either way", async () => {
    env.data = null;
    await open("round3", "supranational-blst", "supranational/blst");
    expect(price()).toContain("Reading the price…");
    expect(screen.getByText("Mostly its own work")).toBeTruthy();
    cleanup();
    env.error = new Error("no answer");
    await open("round3", "supranational-blst", "supranational/blst");
    expect(price()).toContain("The price could not be read. Try again");
    expect(price()).not.toMatch(/\d%/);
  });

  it("an item without a page sends the reader to its contest", async () => {
    await open("zcash-q4", "zebra-block-suppression-and-ipv6-ban-evasion-fix");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/contests/zcash-q4", { replace: true }));
    expect(screen.queryByRole("main")).toBeNull();
  });
});
