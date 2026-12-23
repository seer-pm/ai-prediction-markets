import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import raw from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepRaw } from "./live/sources";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});
const env = vi.hoisted(() => ({ data: null as unknown, error: null }));
vi.mock("./useDeepEnv", () => ({ useDeepEnvData: () => env }));
vi.mock("@/components/ReadinessRail", () => ({ ReadinessRail: () => null }));
vi.mock("@/components/trade/OutcomeTrade", () => ({ OutcomeTrade: () => null }));
vi.mock("@/components/trade/CardWallet", () => ({ CardWallet: () => null }));
vi.mock("@/hooks/useTradeMarket", () => ({ useTradeMarket: () => ({ data: undefined, isLoading: true }) }));
vi.mock("@/components/trade/LimitOrders", () => ({ LimitOrders: () => null }));

import { DeepContestPage } from "./DeepContestPage";
import { DeepIndexPage } from "./DeepIndexPage";
import { restoreTyped, type Typed } from "./keepTyped";

const live = () => buildDeepLive(raw as unknown as DeepRaw);
const Panel = () => null;
const contest = () => <DeepContestPage contestId="round3" finished={false} Component={Panel} active navigate={() => {}} />;
afterEach(cleanup);

describe("a price refresh redraws the page", () => {
  it("with the text, the cursor and the focus of a search box kept, and its filter applied", async () => {
    env.data = live();
    const { container, rerender } = render(contest());
    const box = () => container.querySelector<HTMLInputElement>('.dp-list-find input[type="search"]')!;
    await waitFor(() => expect(box()).toBeTruthy());
    const before = box();
    const rows = container.querySelectorAll("#dp-tree .dp-br").length;
    act(() => before.focus());
    fireEvent.input(before, { target: { value: "helios" } });
    before.setSelectionRange(3, 3);
    const filtered = container.querySelectorAll("#dp-tree .dp-br").length;
    expect(filtered).toBeLessThan(rows);

    env.data = live();
    rerender(contest());
    expect(box()).not.toBe(before); // it was redrawn
    expect(box().value).toBe("helios");
    expect(document.activeElement).toBe(box());
    expect(box().selectionStart).toBe(3);
    expect(container.querySelectorAll("#dp-tree .dp-br").length).toBe(filtered);
  });

  it("gives the text back to a box that is drawn only later, without taking the focus from elsewhere", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const elsewhere = document.body.appendChild(document.createElement("input"));
    elsewhere.focus();
    const typed = { current: [{ box: "ft-find|Find a repository|0", value: "go-eth", cursor: [2, 2] }] as Typed[] };
    const stop = restoreTyped(root, typed);
    root.innerHTML = '<label class="ft-find"><input type="search" placeholder="Find a repository"></label>';
    await waitFor(() => expect(root.querySelector("input")!.value).toBe("go-eth"));
    expect(document.activeElement).toBe(elsewhere);
    expect(typed.current).toEqual([]);
    stop();
    root.remove();
    elsewhere.remove();
  });
});

it("the front page is not redrawn while another page is shown: its funding tree would measure 0 wide", () => {
  const page = (data: ReturnType<typeof live>, active: boolean) => (
    <DeepIndexPage data={data} error={null} navigate={() => {}} active={active} />
  );
  const { container, rerender } = render(page(live(), true));
  const drawn = container.querySelector("main");
  const newer = live();
  rerender(page(newer, false));
  expect(container.querySelector("main")).toBe(drawn);
  rerender(page(newer, true));
  expect(container.querySelector("main")).not.toBe(drawn);
});
