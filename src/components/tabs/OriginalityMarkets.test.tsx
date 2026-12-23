import { cleanup, fireEvent, render as renderBare, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The view under test is the layout: which of chart, predictions bar, table and buttons a round
 * gets. Everything that reads a wallet or the network is replaced by a value the test sets.
 */
const state = vi.hoisted(() => ({
  wallet: {} as Record<string, unknown>,
  rows: [] as Array<Record<string, unknown>>,
  isLoading: false,
  error: null as Error | null,
  marketData: {} as Record<string, unknown>,
  balances: [] as bigint[],
  // Per-token balances, for reads whose answer depends on which tokens are asked about.
  balanceOf: undefined as ((token: string) => bigint) | undefined,
  chartIds: [] as Array<string[] | undefined>,
  charts: undefined as Record<string, unknown> | undefined,
  chartProps: [] as Array<Record<string, unknown>>,
  sellAll: vi.fn(),
}));

vi.mock("@/hooks/useTradeWalletStatus", () => ({ useTradeWalletStatus: () => state.wallet }));
vi.mock("@/hooks/useProcessOriginalityPredictions", () => ({
  useProcessOriginalityPredictions: (predictions: { repo: string }[]) => ({
    data: state.rows,
    ...(() => {
      const { byRepo, unknown } = matchRepos(predictions, ((state.rows ?? []) as { repo: string }[]).map(({ repo }) => repo));
      return { unknownRepos: state.rows ? unknown : [], readCount: state.rows ? Object.keys(byRepo).length : predictions.length };
    })(),
    isLoading: state.isLoading,
    isLoadingBalances: false,
    error: state.error,
    marketIdToRepo: { "0xmarket": "a16z/helios" },
  }),
}));
vi.mock("@/hooks/useMarketCharts", async (actual) => ({
  liveSeries: (await actual<typeof import("@/hooks/useMarketCharts")>()).liveSeries,
  useMarketCharts: (ids: string[] | undefined) => {
    state.chartIds.push(ids);
    return { data: ids ? state.charts : undefined, isLoading: false, error: null };
  },
  useRefreshMarketVolume: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
}));
// The drawn chart (lightweight-charts needs a canvas): what it is handed is the test
vi.mock("@/components/MarketChart", async (actual) => ({
  ...(await actual<typeof import("@/components/MarketChart")>()),
  default: (props: Record<string, unknown>) => {
    state.chartProps.push(props);
    return <div>chart drawn</div>;
  },
}));
vi.mock("@/hooks/useOriginalityMarketsData", () => ({
  useOriginalityMarketsData: () => ({ data: state.marketData }),
}));
vi.mock("@/hooks/useTokensBalances", () => ({
  useTokensBalances: (_account: unknown, tokens: string[] | undefined) => ({
    data: !tokens?.length ? [] : state.balanceOf ? tokens.map(state.balanceOf) : state.balances,
    isLoading: false,
  }),
}));
const idle = { isError: false, error: null, isPending: false, isSuccess: false, progress: undefined, reset: () => {} };
vi.mock("@/hooks/useSellToCollateral", () => ({
  useSellToCollateral: () => ({ ...idle, mutate: state.sellAll }),
}));
vi.mock("@/hooks/useRedeemOriginality", () => ({
  useRedeemOriginality: () => ({ ...idle, mutate: vi.fn() }),
}));

vi.mock("../GenericCSVUpload", () => ({ GenericCSVUpload: () => null }));
vi.mock("@/components/trade/OriginalityTradingInterface", () => ({
  OriginalityTradingInterface: ({ tradeExecutor, leaderboardSubmission, csv }: { tradeExecutor?: string; leaderboardSubmission: { contest: string; legs: unknown[] }; csv: { filePanel: ReactNode } }) => (
    <div data-testid="csv-window" data-wallet={tradeExecutor ?? "none"} data-contest={leaderboardSubmission?.contest} data-legs={JSON.stringify(leaderboardSubmission?.legs)}>
      {csv.filePanel}
    </div>
  ),
}));
vi.mock("../trade/RedeemL2Interface", () => ({ RedeemL2Interface: () => null }));
vi.mock("../trade/SellAllTokensInterface", () => ({
  SellAllTokensInterface: ({
    open,
    onSellAll,
    title = "Sell all positions",
    description,
    phases,
  }: {
    open: boolean;
    onSellAll: () => void;
    title?: string;
    description?: string;
    phases?: string[];
  }) =>
    open ? (
      <button
        onClick={onSellAll}
        data-title={title}
        data-description={description}
        data-phases={phases?.join(",")}
      >
        confirm sell all
      </button>
    ) : null,
}));

import { ContestProvider } from "@/components/contest/ContestContext";
import type { MineRows } from "@/components/contest/contestMine";
import { TooltipProvider } from "@/components/ui";
import { matchRepos } from "@/utils/repoNames";
import { ORIGINALITY_R3_V3_MARKET_IDS } from "@/utils/originalityR3V3Markets";
import { ORIGINALITY_ROUND_3, ORIGINALITY_ROUND_3_INCORRECT } from "@/utils/originalityRounds";
import { OriginalityR3IncorrectMarkets, OriginalityR3Markets } from "./OriginalityMarkets";

const ACCOUNT = "0x00000000000000000000000000000000000000a1";
const EXECUTOR = "0x00000000000000000000000000000000000000e1";
const HELD_ROW = { repo: "a16z/helios", collateralToken: "0xc0", upBalance: 5n, downBalance: 0n };

const connected = {
  account: ACCOUNT,
  tradeExecutor: EXECUTOR,
  canTrade: true,
  isCreated: true,
  isUseOldWallet: false,
};
// A disabled button explains itself in a tooltip, which needs the app's provider.
const render = (ui: ReactElement) => renderBare(<TooltipProvider>{ui}</TooltipProvider>);
const buttons = () => screen.queryAllByRole("button").map((button) => button.textContent);

beforeEach(() => {
  window.localStorage.clear();
  state.wallet = connected;
  state.rows = [HELD_ROW];
  state.isLoading = false;
  state.error = null;
  state.marketData = { markets: [], parentWrappedTokens: [], parentMarketStatus: "open" };
  state.balances = [];
  state.balanceOf = undefined;
  state.chartIds = [];
  state.charts = undefined;
  state.chartProps = [];
  state.sellAll.mockReset();
});
afterEach(cleanup);

it("the CSV window stays the same one when the figures are lost and come back: a trade under way in it goes on", () => {
  const panel = () => <TooltipProvider><OriginalityR3Markets /></TooltipProvider>;
  const { rerender } = renderBare(panel());
  const before = screen.getByTestId("csv-window");
  state.error = new Error("no answer");
  rerender(panel());
  expect(screen.getByText("Market data could not be loaded")).toBeTruthy();
  expect(screen.getByTestId("csv-window")).toBe(before);
  state.error = null;
  rerender(panel());
  expect(screen.queryByText("Market data could not be loaded")).toBeNull();
  expect(screen.getByTestId("csv-window")).toBe(before);
});

describe("the incorrect Round 3 set (withdraw page)", () => {
  it("shows only the Withdraw button to someone holding positions", () => {
    render(<OriginalityR3IncorrectMarkets />);
    expect(buttons()).toEqual(["Withdraw"]);
    expect(screen.getByText("You hold positions in these markets.")).toBeTruthy();
  });

  it("has no predictions upload, no export and no ranking figures", () => {
    const { container } = render(<OriginalityR3IncorrectMarkets />);
    expect(container.textContent).not.toMatch(/prediction|upload|export|withdraw tokens|start trading/i);
  });

  it("does not fetch chart history it will not draw", () => {
    render(<OriginalityR3IncorrectMarkets />);
    expect(state.chartIds.every((ids) => ids === undefined)).toBe(true);
  });

  it("withdraws against the incorrect set's own parent, merging matched pairs first", () => {
    render(<OriginalityR3IncorrectMarkets />);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const confirm = screen.getByRole("button", { name: "confirm sell all" });
    expect(confirm.getAttribute("data-title")).toBe("Withdraw");
    fireEvent.click(confirm);
    expect(state.sellAll).toHaveBeenCalledTimes(1);
    expect(state.sellAll.mock.calls[0][0]).toMatchObject({
      tradeExecutor: EXECUTOR,
      parentMarketId: ORIGINALITY_ROUND_3_INCORRECT.parentMarketId,
      parentInvalidToken: ORIGINALITY_ROUND_3_INCORRECT.parentInvalidToken,
      middleMarkets: undefined,
    });
  });

  it("disables Withdraw and says so when the wallet holds nothing", () => {
    state.rows = [{ ...HELD_ROW, upBalance: 0n }];
    render(<OriginalityR3IncorrectMarkets />);
    // Soft-disabled, so its reason stays reachable: `aria-disabled`, and a click does nothing.
    const sell = screen.getByRole("button", { name: "Withdraw" });
    expect(sell.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(sell);
    expect(screen.queryByRole("button", { name: "confirm sell all" })).toBeNull();
    expect(screen.getByText("You hold no positions in these markets.")).toBeTruthy();
  });

  it("offers Redeem once the set has resolved and the wallet holds a payout", () => {
    state.rows = [{ ...HELD_ROW, upBalance: 0n }];
    state.marketData = { markets: [], parentWrappedTokens: ["0xp1", "0xp2"], parentMarketStatus: "closed" };
    state.balances = [3n, 0n];
    render(<OriginalityR3IncorrectMarkets />);
    expect(buttons()).toEqual(["Withdraw", "Redeem to sUSDS"]);
    expect(screen.getByText("You hold a payout from these markets.")).toBeTruthy();
  });

  it("does not offer Redeem before the set has resolved, whatever the wallet holds", () => {
    state.marketData = { markets: [], parentWrappedTokens: ["0xp1", "0xp2"], parentMarketStatus: "open" };
    state.balances = [3n, 0n];
    render(<OriginalityR3IncorrectMarkets />);
    expect(buttons()).toEqual(["Withdraw"]);
  });

  it("asks a visitor with no wallet to connect, and offers no buttons", () => {
    state.wallet = { account: undefined, tradeExecutor: undefined, canTrade: false, isCreated: false, isUseOldWallet: false };
    render(<OriginalityR3IncorrectMarkets />);
    expect(buttons()).toEqual([]);
    expect(screen.getByText("Connect the wallet you traded with to see your positions.")).toBeTruthy();
  });

  it("tells a wallet with no trade wallet that it holds nothing", () => {
    state.wallet = { ...connected, tradeExecutor: undefined, canTrade: false, isCreated: false };
    render(<OriginalityR3IncorrectMarkets />);
    expect(buttons()).toEqual([]);
    expect(screen.getByText(/has no trade wallet/)).toBeTruthy();
  });

  it("says it is still reading rather than claiming the wallet is empty", () => {
    state.rows = [];
    state.isLoading = true;
    render(<OriginalityR3IncorrectMarkets />);
    expect(screen.getByText("Reading your positions…")).toBeTruthy();
    expect(screen.queryByText("You hold no positions in these markets.")).toBeNull();
  });
});

describe("the corrected Round 3 tab", () => {
  // The contest page dropped the positions table (2026-12-10): every action stays, the table's
  // export joins them, and its per-row figures go to the ranking. The over-time chart came back
  // (2026-12-18), above the ranking.
  const series = (outcomeName: string, price: number) => ({
    marketId: "0xmarket",
    outcomeName,
    outcomeId: `0x${outcomeName}`,
    points: [[1_800_000_000, price]],
    lastPrice: price,
  });

  it("draws every repository's prices over time in the page's slot above the ranking: UP the line, DOWN its pair", () => {
    state.charts = {
      "0xmarket": { series: [series("DOWN", 0.2), series("UP", 0.8), series("Invalid result", 0)] },
    };
    const slot = document.createElement("div");
    const { container } = render(
      <ContestProvider finished={false} contestId="round3" chartSlot={slot}>
        <OriginalityR3Markets />
      </ContestProvider>,
    );
    expect(slot.textContent).toContain("chart drawn");
    expect(container.textContent).not.toContain("chart drawn");
    const props = state.chartProps.at(-1)!;
    expect(props.title).toBe("Share of original work over time");
    expect(props.keys).toEqual({ line: "original (UP price)", pair: "dependencies (DOWN price)" });
    const [line] = props.data as Array<{ outcomeName: string; lastPrice: number; pair?: { outcomeName: string } }>;
    expect(line.outcomeName).toBe("a16z/helios");
    expect(line.lastPrice).toBe(0.8);
    expect(line.pair?.outcomeName).toBe("DOWN");
  });

  it("says it is loading, in the slot, until the price history arrives", () => {
    const slot = document.createElement("div");
    render(
      <ContestProvider finished={false} contestId="round3" chartSlot={slot}>
        <OriginalityR3Markets />
      </ContestProvider>,
    );
    expect(slot.querySelector("h2")?.textContent).toBe("Share of original work over time");
    expect(slot.querySelector('[aria-label="Loading the chart"]')).toBeTruthy();
  });

  it("has only its wallet actions in the card, and the file with its downloads in the CSV window", () => {
    const card = document.body.appendChild(document.createElement("div"));
    render(
      <ContestProvider
        finished={false}
        contestId="round3"
        rail={card}
        csv={{ isOpen: true, setOpen() {}, report() {}, state: { loaded: 0, run: "idle" } }}
      >
        <OriginalityR3Markets />
      </ContestProvider>,
    );
    expect([...card.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Sell all positions"]);
    const inWindow = [...screen.getByTestId("csv-window").querySelectorAll("button")].map((b) => b.textContent);
    expect(inWindow).toEqual(expect.arrayContaining(["CSV template", "Market prices"]));
    card.remove();
  });

  it("says what was read from the file, and names what is not in the contest", () => {
    window.localStorage.setItem(
      ORIGINALITY_ROUND_3.predictionsStorageKey,
      JSON.stringify([{ repo: "a16z/helios", originality: 0.6 }, { repo: "not/here", originality: 0.4 }]),
    );
    window.localStorage.setItem(`${ORIGINALITY_ROUND_3.predictionsStorageKey}-blank`, "3");
    state.rows = [HELD_ROW, { ...HELD_ROW, repo: "b/b" }];
    render(<OriginalityR3Markets />);
    const lines = [...screen.getByTestId("csv-window").querySelectorAll(".dp-read li")].map((li) => li.textContent);
    expect(lines).toEqual([
      "1 prediction read of 2 repositories",
      "3 rows skipped: no originality in them",
      "1 row skipped: not a repository of this contest (not/here)",
      "1 repository without a prediction: not traded",
    ]);
  });

  it("hands the ranking your balances, and your target and difference once a file is loaded", () => {
    const published: Array<MineRows | null> = [];
    const page = (ui: ReactElement) =>
      render(
        <ContestProvider finished={false} contestId="round3" publishMine={(r) => published.push(r)}>
          {ui}
        </ContestProvider>,
      );
    state.rows = [{ ...HELD_ROW, upBalance: 5n * 10n ** 18n, predictedOriginality: 0.62, upDifference: 0.1 }];
    page(<OriginalityR3Markets />);
    // A side held at zero is left out: the line names only what the wallet holds
    expect(published.at(-1)?.["a16z/helios"]?.map((c) => `${c.label} ${c.value}`)).toEqual(["UP 5.00"]);
    cleanup();
    window.localStorage.setItem(ORIGINALITY_ROUND_3.predictionsStorageKey, JSON.stringify([{ repo: "a16z/helios", originality: 0.62 }]));
    page(<OriginalityR3Markets />);
    expect(published.at(-1)?.["a16z/helios"]?.map((c) => `${c.label} ${c.value}`)).toEqual([
      "Your target 0.6200",
      "UP 5.00",
      "Difference UP +0.1000",
    ]);
  });

  it("gives a row the wallet holds nothing of no line at all", () => {
    const published: Array<MineRows | null> = [];
    state.rows = [{ ...HELD_ROW, upBalance: 0n, downBalance: 0n }];
    render(
      <ContestProvider finished={false} contestId="round3" publishMine={(r) => published.push(r)}>
        <OriginalityR3Markets />
      </ContestProvider>,
    );
    expect(published.at(-1)).toEqual({});
  });

  it("shows nothing of yours to a visitor with no wallet and no file", () => {
    const published: Array<MineRows | null> = [];
    state.wallet = { account: undefined, tradeExecutor: undefined, canTrade: false, isCreated: false, isUseOldWallet: false };
    render(
      <ContestProvider finished={false} contestId="round3" publishMine={(r) => published.push(r)}>
        <OriginalityR3Markets />
      </ContestProvider>,
    );
    expect(published.at(-1)).toBeNull();
  });

  it("submits each predicted repo to the Round 3 contest, against its UP outcome", () => {
    const [repoMarket] = ORIGINALITY_R3_V3_MARKET_IDS;
    state.rows = [
      { ...HELD_ROW, marketId: repoMarket, predictedOriginality: 0.62 },
      // Not one of the 98 repo markets: the endpoint would refuse the whole submission over it.
      { ...HELD_ROW, repo: "elsewhere", marketId: "0x00000000000000000000000000000000000000ff", predictedOriginality: 0.5 },
    ];
    render(<OriginalityR3Markets />);
    const submit = screen.getByTestId("csv-window");
    expect(submit.getAttribute("data-contest")).toBe("round3");
    expect(JSON.parse(submit.getAttribute("data-legs") ?? "[]")).toEqual([
      { marketId: repoMarket.toLowerCase(), outcomeIndex: 1, prediction: 0.62 },
    ]);
  });

  it("has the CSV window without a trade wallet too, where predictions can be checked and submitted", () => {
    state.wallet = { ...connected, tradeExecutor: undefined, canTrade: false, isCreated: false };
    render(<OriginalityR3Markets />);
    expect(screen.getByTestId("csv-window").dataset).toMatchObject({ wallet: "none", contest: "round3" });
  });

  it("keeps its Sell all name, and says matched pairs are merged before the rest is sold", () => {
    render(<OriginalityR3Markets />);
    fireEvent.click(screen.getByRole("button", { name: "Sell all positions" }));
    const confirm = screen.getByRole("button", { name: "confirm sell all" });
    expect(confirm.getAttribute("data-title")).toBe("Sell all positions");
    expect(confirm.getAttribute("data-description")).toMatch(/^Merges your matched UP and DOWN tokens/);
    // The ledger lists the merge ahead of the quotes, the order the run takes.
    expect(confirm.getAttribute("data-phases")).toBe("authorize,unwind,requote,sell,merge,settle");
    fireEvent.click(confirm);
    expect(state.sellAll.mock.calls[0][0]).toMatchObject({
      tradeExecutor: EXECUTOR,
      parentMarketId: ORIGINALITY_ROUND_3.parentMarketId,
      middleMarkets: ORIGINALITY_ROUND_3.middleMarkets,
    });
  });

});

// A run that stopped after its mint: no UP or DOWN anywhere, the sUSDS held as a complete set of the
// parent's bundle tokens and Invalid (2026-11-01, 50 of each). Sell all ends with the merge that
// returns it, and while the parent is open it is the only way back.
describe("the corrected Round 3 tab, holding only complete sets", () => {
  const SET = 50n * 10n ** 18n;
  const bundles = ORIGINALITY_ROUND_3.middleMarkets!.map((middle) => middle.collateralToken);
  const lower = (tokens: readonly string[]) => tokens.map((token) => token.toLowerCase());
  const holding = (tokens: readonly string[], amount = SET) => {
    const held = new Set(lower(tokens));
    state.balanceOf = (token) => (held.has(token.toLowerCase()) ? amount : 0n);
  };
  const sellAllButton = () => screen.getByRole("button", { name: "Sell all positions" });

  beforeEach(() => {
    state.rows = [{ ...HELD_ROW, upBalance: 0n, downBalance: 0n }];
  });

  it("enables Sell all over a complete bundle set, and runs it", () => {
    holding([...bundles, ORIGINALITY_ROUND_3.parentInvalidToken]);
    render(<OriginalityR3Markets />);

    expect(sellAllButton().getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(sellAllButton());
    fireEvent.click(screen.getByRole("button", { name: "confirm sell all" }));
    expect(state.sellAll).toHaveBeenCalledTimes(1);
  });

  it("keeps it disabled when the set is short its Invalid leg — the merge would revert", () => {
    holding(bundles);
    render(<OriginalityR3Markets />);

    expect(sellAllButton().getAttribute("aria-disabled")).toBe("true");
  });

  it("enables it over one middle market's complete set", () => {
    holding(ORIGINALITY_ROUND_3.middleMarkets![1].wrappedTokens);
    render(<OriginalityR3Markets />);

    expect(sellAllButton().getAttribute("aria-disabled")).not.toBe("true");
  });

  it("keeps it disabled when nothing is held", () => {
    holding([]);
    render(<OriginalityR3Markets />);

    expect(sellAllButton().getAttribute("aria-disabled")).toBe("true");
  });
});
