/**
 * The contest page puts Deep's run controls (ContestBar: upload, run, sell all, redeem, submit) in
 * the winner's trade card. They must reach the page while the live data loads, with real rows, with
 * no rows, and when the winner's page cannot be drawn (audit D8, D10).
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContestBar } from "@/components/contest/ContestBar";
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

function page(contestId = "round3") {
  return render(
    <DeepContestPage contestId={contestId} finished={false} Component={Panel} active navigate={() => {}} />,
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
