/**
 * The contest page puts Deep's run controls (ContestBar: upload, run, sell all, redeem, submit) in
 * the winner's trade card. They must reach the page while the live data loads, with real rows, with
 * no rows, and when the winner's page cannot be drawn (audit D8, D10).
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContestBar } from "@/components/contest/ContestBar";
import { ContestChart } from "@/components/contest/ContestChart";
import { rowKey, usePublishMine, type MineRows } from "@/components/contest/contestMine";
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
vi.mock("@/components/ReadinessRail", () => ({ ReadinessRail: () => null }));

import { DeepContestPage } from "./DeepContestPage";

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
    expect(container.querySelector(".dp-tree")?.classList.contains("dp-tree--you")).toBe(true);
    expect(container.querySelectorAll("#dp-tree .dp-you")).toHaveLength(1);
    expect(container.querySelector("#dp-tree .dp-you")?.textContent).toMatch(/Your target\s*0\.7000.*Difference UP\s*-0\.1000/);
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
