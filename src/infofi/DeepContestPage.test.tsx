/**
 * The contest page puts Deep's run controls (ContestBar: upload, run, sell all, redeem, submit) in
 * the winner's trade card. They must reach the page while the live data loads, with real rows, with
 * no rows, and when the winner's page cannot be drawn (audit D8, D10).
 */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContestBar } from "@/components/contest/ContestBar";
import { ContestChart } from "@/components/contest/ContestChart";
import { useContest } from "@/components/contest/contestState";
import { rowKey, usePublishMine, type HoldingsState, type MineRows } from "@/components/contest/contestMine";
import raw from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepLive } from "./live";
import type { DeepRaw } from "./live/sources";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});

const env = vi.hoisted(() => ({ data: null as unknown, error: null as Error | null }));
vi.mock("./useDeepEnv", () => ({ useDeepEnvData: () => env }));
vi.mock("@/components/ReadinessRail", () => ({ ReadinessRail: ({ variant }: { variant: string }) => <i data-steps={variant} /> }));
vi.mock("@/components/trade/CardWallet", () => ({ CardWallet: () => null }));
vi.mock("@/components/trade/OutcomeTrade", () => ({
  OutcomeTrade: ({ picked }: { picked: { name: string } }) => <input aria-label="You pay" data-form={picked.name} />,
}));
vi.mock("@/hooks/useTokensBalances", () => ({ useTokensBalances: () => ({ data: undefined }) }));
vi.mock("@/hooks/useTradeWalletStatus", () => ({ useTradeWalletStatus: () => ({}) }));
const market = vi.hoisted(() => ({ isConditional: true, isSettled: false }));
const reads = vi.hoisted(() => ({ isDown: false, again: vi.fn() }));
vi.mock("@/hooks/useTradeMarket", () => ({
  useTradeMarket: (ref?: object) => ({
    data: ref && !reads.isDown ? { ...market, outcomes: [] } : undefined, isLoading: false, isError: reads.isDown, refetch: reads.again,
  }),
}));
vi.mock("@/components/trade/LimitOrders", () => ({ LimitOrders: ({ rows }: { rows: object[] }) => <i data-orders={rows.length} /> }));

import { DeepContestPage } from "./DeepContestPage";

vi.mock("@/utils/contests", async (original) => (await import("@/test/grantsRoundOpen")).grantsRoundOpen(await original()));

const live = () => buildDeepLive(raw as unknown as DeepRaw);
const Panel = () => <ContestBar predictionCount={0} onUpload={() => {}} />;

function page(contestId = "round3", active = true, Component: React.ComponentType = Panel) {
  return render(
    <DeepContestPage contestId={contestId} finished={false} Component={Component} active={active} navigate={() => {}} />,
  );
}
const card = (c: HTMLElement) => c.querySelector(".if-trade");
const upload = (c: HTMLElement) =>
  [...(card(c)?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.includes("Upload predictions"));

afterEach(() => {
  cleanup();
  env.data = null;
  env.error = null;
});

describe("DeepContestPage run controls", () => {
  it("are in the trade card before the live data arrives", async () => {
    const { container } = page();
    await waitFor(() => expect(upload(container)).toBeTruthy());
    expect(container.querySelector("#dp-side .if-trade")).toBeTruthy();
  });

  it("are in the trade card with real rows, beside the ranking", async () => {
    env.data = live();
    const { container } = page();
    await waitFor(() => expect(upload(container)).toBeTruthy());
    expect(container.querySelectorAll("#dp-tree .dp-br").length).toBeGreaterThan(5);
    expect(container.querySelector("#dp-h1")?.textContent).toMatch(/Round 3/);
  });

  it("are in the trade card when the contest has no rows", async () => {
    const d = live();
    env.data = { ...d, DT: { ...d.DT, originality: [] } } as DeepLive;
    const { container } = page();
    await waitFor(() => expect(upload(container)).toBeTruthy());
    expect(container.querySelector("#dp-tree .dp-br")).toBeNull();
    expect(container.querySelector("#dp-side")?.textContent).toMatch(/No published prices/);
  });

  it("are in the trade card when the winner's page cannot be drawn", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = live();
    env.data = { ...d, D: { deep: { ...d.D.deep, contests: null } } } as unknown as DeepLive;
    const { container } = page();
    await waitFor(() => expect(upload(container)).toBeTruthy());
    expect(container.querySelector("#dp-notice")?.textContent).toMatch(/could not be drawn/);
  });
});

describe("DeepContestPage limit orders", () => {
  const listed = (c: HTMLElement) => c.querySelector(".dp-one-host [data-orders]")?.getAttribute("data-orders");

  it("are looked up with the page's rows, and without any when its figures do not load", async () => {
    const { container, unmount } = page();
    await waitFor(() => expect(upload(container)).toBeTruthy());
    expect(listed(container), "nothing while it loads").toBeUndefined();
    unmount();
    env.error = new Error("no answer");
    const failed = page();
    await waitFor(() => expect(listed(failed.container)).toBe("0"));
    failed.unmount();
    [env.data, env.error] = [live(), null];
    const { container: drawn } = page();
    await waitFor(() => expect(Number(listed(drawn))).toBeGreaterThan(0));
  });
});

describe("DeepContestPage trade card", () => {
  const picker = (c: HTMLElement) => c.querySelector<HTMLSelectElement>("#dp-side .dp-pick select")!;
  const pick = (c: HTMLElement, i: number) => act(() => void fireEvent.change(picker(c), { target: { value: String(i) } }));
  const redraw = (view: ReturnType<typeof page>, id: string) => {
    env.data = live();
    view.rerender(<DeepContestPage contestId={id} finished={false} Component={Panel} active navigate={() => {}} />);
  };
  afterEach(() => void Object.assign(market, { isConditional: true, isSettled: false }));

  it("offers every outcome in the picker, and keeps the pick and what was typed when new data redraws the page", async () => {
    market.isConditional = false;
    env.data = live();
    const view = page("zcash-q4");
    const { container } = view;
    await waitFor(() => expect(picker(container)?.options.length).toBeGreaterThan(15));
    expect(container.querySelector("#dp-trade-cta")?.textContent).toBe("Trade an outcome");
    expect(container.querySelector(".dp-pick")?.textContent).toMatch(/^Proposal · \d+/);
    const { text } = picker(container).options[7];
    pick(container, 7);
    const form = () => container.querySelector<HTMLInputElement>("[data-form]")!;
    expect(form().dataset.form).toBe(text);
    expect(container.querySelector('.dp-cg-b[aria-current="true"]')?.getAttribute("data-i")).toBe("7");
    expect(container.querySelector("[data-steps]")?.getAttribute("data-steps")).toBe("step");
    form().value = "25";
    const before = picker(container);
    redraw(view, "zcash-q4");
    await waitFor(() => expect(picker(container)).not.toBe(before));
    expect(picker(container).value).toBe("7");
    expect([form().dataset.form, form().value]).toEqual([text, "25"]);
    // The other way round: a row picked in the ranking
    act(() => container.querySelector<HTMLButtonElement>('#dp-tree .dp-br[data-i="2"]')!.click());
    expect(picker(container).value).toBe("2");
  });

  it("says that a market could not be read, or has settled, instead of how its contest is traded", async () => {
    market.isConditional = false;
    reads.isDown = true;
    env.data = live();
    const view = page("zcash-q4");
    const { container } = view;
    const says = () => container.querySelector(".dp-facts")?.textContent;
    await waitFor(() => expect(says()).toMatch(/could not be read/));
    expect(says()).not.toMatch(/many|settled/);
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    expect(reads.again).toHaveBeenCalledOnce();
    reads.isDown = false;
    market.isSettled = true;
    redraw(view, "zcash-q4");
    await waitFor(() => expect(says()).toMatch(/has settled/));
    expect(says()).not.toMatch(/many|could not/);
    market.isSettled = false;
    redraw(view, "zcash-q4");
    await waitFor(() => expect(container.querySelector("[data-form]")).toBeTruthy());
    expect(container.querySelector("#dp-trade-cta")?.textContent).toBe("Trade an outcome");
  });

  it("has no form for a market paid with another market's token, also where every row is a market of its own", async () => {
    env.data = live();
    const { container } = page("zcash-q4"); // `market` says it is conditional
    await waitFor(() => expect(container.querySelector(".dp-facts")).toBeTruthy());
    expect(container.querySelector("[data-form]")).toBeNull();
  });

  it("shows prices and the way to trade, not a form, where outcomes are paid with another market's token", async () => {
    env.data = live();
    const Reporting = () => {
      const { csv } = useContest();
      const report = csv?.report;
      useEffect(() => report?.({ loaded: 0, run: "idle" }), [report]);
      return <Panel />;
    };
    const { container } = page("round3", true, Reporting);
    await waitFor(() => expect(container.querySelector(".dp-facts")).toBeTruthy());
    expect(container.querySelector("[data-form]")).toBeNull();
    expect(container.querySelector(".dp-facts")?.textContent).toMatch(
      /More original[\d.]+%Less original[\d.]+%This contest is traded for many repositories at once\. Trade with CSV$/,
    );
    expect(upload(container)).toBeUndefined(); // the file is the window's
    const says = () => ["#dp-hint", "#dp-trade-cta", "#dp-tradebar-label"].map((id) => container.querySelector(id)?.textContent);
    expect(says()).toEqual(["Pick a row to see it.", "See a repository", expect.stringMatching(/^See \S+$/)]);
    const first = says()[2];
    pick(container, 3);
    expect(says()[2]).toMatch(/^See \S+$/);
    expect(says()[2]).not.toBe(first);
    expect([...container.querySelectorAll(".dp-ctas a, .dp-ctas button")].map((b) => b.textContent)).toEqual(["Trade with CSV"]);
  });
});

describe("DeepContestPage drawing", () => {
  it("draws data that landed while the page was hidden only once it is shown (a hidden chart measures 0 wide)", async () => {
    env.data = live();
    const { container, rerender } = page("round3", false);
    await waitFor(() => expect(upload(container)).toBeTruthy());
    expect(container.querySelector("#dp-tree .dp-br")).toBeNull();
    rerender(<DeepContestPage contestId="round3" finished={false} Component={Panel} active navigate={() => {}} />);
    await waitFor(() => expect(container.querySelectorAll("#dp-tree .dp-br").length).toBeGreaterThan(5));
  });

  it("closes a sheet open when new data redraws the page, so its dark scrim is not left on screen alone", async () => {
    env.data = live();
    const { container, rerender } = page();
    await waitFor(() => expect(container.querySelectorAll("#dp-tree .dp-br").length).toBeGreaterThan(5));
    const ui = (window as unknown as { SeerUI: { sheet: { open: (el: HTMLElement) => void } } }).SeerUI;
    ui.sheet.open(container.querySelector<HTMLElement>("#dp-dv-sheet")!);
    await waitFor(() => expect(document.querySelector(".ef-scrim")?.getAttribute("data-open")).toBe("true"));
    env.data = live(); // the pool figures landing: a new data object, so the page is drawn again
    rerender(<DeepContestPage contestId="round3" finished={false} Component={Panel} active navigate={() => {}} />);
    await waitFor(() => expect(document.querySelector(".ef-scrim")?.getAttribute("data-open")).toBe("false"));
  });

  it("puts the panel's per-row figures (the old table's Balance, target and Difference) in the ranking rows", async () => {
    const d = live();
    env.data = d;
    // The top-ranked repository, so it is among the rows drawn before "Show all"
    const top = [...d.DT.originality].sort((a, b) => b.up - a.up)[0];
    const key = rowKey(top.repo);
    const mine: MineRows = { [key]: [{ label: "Your target", value: "0.7000" }, { label: "Difference UP", value: "-0.1000", tone: "neg" }] };
    const WithMine = () => {
      usePublishMine(mine);
      return <Panel />;
    };
    const { container } = page("round3", true, WithMine);
    await waitFor(() => expect(container.querySelector("#dp-tree .dp-you")).toBeTruthy());
    expect(container.querySelectorAll("#dp-tree .dp-you")).toHaveLength(1);
    expect(container.querySelector("#dp-tree .dp-you")?.textContent).toMatch(/Your target\s*0\.7000.*Difference UP\s*-0\.1000/);
    // Only that row grows by a line: the others stay one line each
    const grown = [...container.querySelectorAll("#dp-tree .dp-li--mine")];
    expect(grown).toHaveLength(1);
    expect(grown[0].querySelector(".dp-you")).toBeTruthy();
  });

  it("lists the top 15 rows, then every row on \"Show all\" and the top 15 again on \"Show fewer\"", async () => {
    const d = live();
    env.data = d;
    const total = d.DT.originality.length;
    expect(total).toBeGreaterThan(15);
    const { container } = page("round3", true);
    const rows = () => container.querySelectorAll("#dp-tree .dp-br").length;
    const button = (name: RegExp) =>
      [...container.querySelectorAll<HTMLButtonElement>("#dp-tree button.dp-more")].find((b) => name.test(b.textContent ?? ""));
    await waitFor(() => expect(rows()).toBe(15));
    expect(button(/^Show all/)?.textContent).toBe(`Show all ${total}`);
    expect(button(/^Show fewer/)).toBeUndefined();
    button(/^Show all/)!.click();
    expect(rows()).toBe(total);
    expect(button(/^Show all/)).toBeUndefined();
    button(/^Show fewer/)!.click();
    expect(rows()).toBe(15);
    expect(button(/^Show all/)).toBeTruthy();
  });

  it("finds a row below the top 15 with the filter, and a click on it still picks it", async () => {
    const d = live();
    env.data = d;
    const sorted = [...d.DT.originality].sort((a, b) => b.up - a.up);
    // The last row of the ranking, well below the top 15
    const far = sorted[sorted.length - 1];
    const needle = far.repo.split("/").pop()!;
    const { container } = page("round3", true);
    await waitFor(() => expect(container.querySelectorAll("#dp-tree .dp-br").length).toBe(15));
    const box = container.querySelector<HTMLInputElement>('.dp-list-find input[type="search"]')!;
    box.value = needle;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    const hit = [...container.querySelectorAll<HTMLButtonElement>("#dp-tree .dp-br")].find((b) => b.querySelector(".dp-nm")?.getAttribute("title") === far.repo);
    expect(hit).toBeTruthy();
    hit!.click();
    expect(hit!.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("#dp-tradebar-label")?.textContent).toContain(needle);
  });

  it("shows only what the trade wallet holds on \"Mine\", with the filter, across a redraw, and never calls unread holdings none", async () => {
    const d = live();
    env.data = d;
    const sorted = [...d.DT.originality].sort((a, b) => b.up - a.up);
    const [first, last] = [sorted[0], sorted[sorted.length - 1]]; // the last is well below the top 15
    const held = (name: string) => ({ [rowKey(name)]: [{ label: "UP", value: "5", held: true as const }] });
    const both: MineRows = { ...held(first.repo), ...held(last.repo), [rowKey(sorted[1].repo)]: [{ label: "Your target", value: "0.5" }] };
    let publish: (rows: MineRows | null, state: HoldingsState) => void = () => {};
    const Mine = () => {
      const [now, set] = useState<[MineRows | null, HoldingsState]>([null, "off"]);
      publish = (...next) => act(() => set(next));
      usePublishMine(...now);
      return <Panel />;
    };
    const { container, rerender } = page("round3", true, Mine);
    const names = () => [...container.querySelectorAll("#dp-tree .dp-nm")].map((n) => n.getAttribute("title"));
    const button = () => container.querySelector<HTMLButtonElement>("#dp-tree .dp-mine")!;
    const says = () => container.querySelector("#dp-tree [role=status]")?.textContent;
    await waitFor(() => expect(names()).toHaveLength(15));
    expect(button().hidden).toBe(true); // no wallet

    publish({}, "loading");
    expect(button().hidden).toBe(false);
    button().click();
    expect(says()).toBe("Reading what your trade wallet holds…");
    publish({}, "failed");
    expect(says()).toMatch(/could not be read/);
    publish({}, "none");
    expect(says()).toBe("You have no trade wallet yet, so you hold none of these repositories.");
    publish({}, "read");
    expect(says()).toBe("Your trade wallet holds none of these repositories yet.");
    publish(both, "read");
    expect(names()).toEqual([first.repo, last.repo]);
    expect(button().textContent).toBe("Mine · 2");
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(`#dp-tree .dp-li:last-child .dp-rank`)?.textContent).toBe(String(sorted.length)); // its real rank

    // The pool figures land: the page is drawn again
    env.data = live();
    rerender(<DeepContestPage contestId="round3" finished={false} Component={Mine} active navigate={() => {}} />);
    await waitFor(() => expect(names()).toEqual([first.repo, last.repo]));

    const filter = (text: string) => {
      const box = container.querySelector<HTMLInputElement>('.dp-list-find input[type="search"]')!;
      box.value = text;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    };
    filter(last.repo.split("/").pop()!);
    expect(names()).toEqual([last.repo]);
    filter("nothing-like-this");
    expect(says()).toMatch(/None of the repositories you hold match/);
    filter("");
    button().click();
    expect(names()).toHaveLength(15);

    button().click();
    publish(null, "off"); // the wallet is disconnected
    expect(names()).toHaveLength(15);
  });

  it("puts the panel's prices-over-time chart above the ranking, and keeps it there when new data redraws the page", async () => {
    env.data = live();
    const WithChart = () => (
      <>
        <ContestChart data={undefined} isLoading title="Share of original work over time" />
        <Panel />
      </>
    );
    const { container, rerender } = page("round3", true, WithChart);
    await waitFor(() => expect(container.querySelectorAll("#dp-tree .dp-br").length).toBeGreaterThan(5));
    const where = () => {
      const slot = container.querySelector("#dp-overtime-slot");
      const ranking = container.querySelector(".dp-ranking");
      return {
        inSlot: slot?.querySelector(".dp-overtime h2")?.textContent,
        above: !!(slot && ranking && slot.compareDocumentPosition(ranking) & Node.DOCUMENT_POSITION_FOLLOWING),
        copies: container.querySelectorAll(".dp-overtime h2").length,
      };
    };
    expect(where()).toEqual({ inSlot: "Share of original work over time", above: true, copies: 1 });
    // The pool figures land: deep.js redraws the page's markup; the chart's host moves into the new slot
    env.data = live();
    rerender(<DeepContestPage contestId="round3" finished={false} Component={WithChart} active navigate={() => {}} />);
    await waitFor(() => expect(container.querySelectorAll("#dp-tree .dp-br").length).toBeGreaterThan(5));
    expect(where()).toEqual({ inSlot: "Share of original work over time", above: true, copies: 1 });
  });
});

describe("DeepContestPage ended contest", () => {
  const says = (c: HTMLElement) => c.querySelector("#dp-side .if-trade-closed")?.textContent;

  it.each([
    ["none", "This contest has ended. Winning tokens redeem for sUSDS once the result is in."],
    ["some", "This contest has ended. Winning tokens redeem for sUSDS once the result is in."],
    ["all", "This market has settled. Winning tokens redeem for sUSDS."],
  ] as const)("says settled only once every market has: %s in", async (state, text) => {
    const data = live();
    env.data = { ...data, settlement: { ...data.settlement, "zcash-q4": state } };
    const { container } = render(
      <DeepContestPage contestId="zcash-q4" finished Component={Panel} active navigate={() => {}} />,
    );
    await waitFor(() => expect(says(container)).toBe(text));
  });
});
