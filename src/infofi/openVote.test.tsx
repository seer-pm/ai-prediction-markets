/**
 * While a contest's vote is open, its page must not read as a score: only outcomes whose market has
 * paid out count as called right or wrong. Every contest page is drawn with no result, with some and
 * with all of them.
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEEP_CONTESTS, type Contest } from "@/utils/contests";
import fixture from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepRaw } from "./live/sources";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});
const env = vi.hoisted(() => ({ data: null as unknown, error: null as Error | null }));
vi.mock("./useDeepEnv", () => ({ useDeepEnvData: () => env }));
vi.mock("@/components/ReadinessRail", () => ({ ReadinessRail: () => null }));
vi.mock("@/components/trade/LimitOrders", () => ({ LimitOrders: () => null }));
vi.mock("@/components/trade/OutcomeTrade", () => ({ OutcomeTrade: () => null }));
vi.mock("@/components/trade/CardWallet", () => ({ CardWallet: () => null }));
vi.mock("@/hooks/useTradeMarket", () => ({ useTradeMarket: () => ({ data: undefined, isLoading: true }) }));

import { DeepContestPage } from "./DeepContestPage";

const CONTESTS = (DEEP_CONTESTS as readonly Contest[]).filter((c) => !c.incorrect);
type Settled = { payoutReported: boolean; payoutNumerators: string[] };

/** The first `n` markets of a yes/no contest paid out YES, the rest open */
function yesNo(key: "zcash" | "zcashQ4", n: number) {
  const raw = structuredClone(fixture) as unknown as DeepRaw;
  const source = raw[key]!;
  const order = Object.values(source.marketsData).sort((a, b) => (b.yesPrice ?? -1) - (a.yesPrice ?? -1)).map((m) => m.id.toLowerCase());
  for (const m of source.markets as Settled[] & { id: string }[]) {
    const paid = order.indexOf(m.id.toLowerCase()) < n;
    m.payoutReported = paid;
    m.payoutNumerators = paid ? ["1", "0", "0"] : ["0", "0", "0"];
  }
  return raw;
}
function ballot(n: number) {
  const raw = structuredClone(fixture) as unknown as DeepRaw;
  raw.nu7!.markets.slice(n).forEach((m) => Object.assign(m, { payoutReported: false, payoutNumerators: m.payoutNumerators.map(() => "0") }));
  return raw;
}
/** Nothing has paid out anywhere */
function unpaid() {
  const walk = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(walk)
      : x && typeof x === "object"
        ? Object.fromEntries(
            Object.entries(x).map(([k, v]) => [k, k === "payoutReported" ? false : k === "payoutNumerators" ? (v as string[]).map(() => "0") : walk(v)]),
          )
        : x;
  return walk(structuredClone(fixture)) as DeepRaw;
}

async function page(id: string, raw: DeepRaw, search = "") {
  window.history.replaceState(null, "", `/contests/${id}${search}`);
  env.data = buildDeepLive(raw);
  const { container } = render(<DeepContestPage contestId={id} finished={false} Component={() => null} active navigate={() => {}} />);
  await waitFor(() => expect(container.querySelector("#dp-tree .dp-br")).toBeTruthy());
  return container;
}
const text = (c: HTMLElement, sel: string) => c.querySelector(sel)?.textContent ?? "";
const boxes = (c: HTMLElement) => [...c.querySelectorAll(".dp-cg-h")].map((h) => h.textContent);
const squares = (c: HTMLElement) => c.querySelectorAll(".dp-cg-b").length;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe.each([["zcash", "zcash"], ["zcash-q4", "zcashQ4"]] as const)("%s, a yes/no contest", (id, key) => {
  it("without a result, says so and scores nothing", async () => {
    const c = await page(id, yesNo(key, 0));
    expect(text(c, "#dp-split-h")).toBe("The market's call before the result.");
    expect(text(c, ".dp-sec-line")).toBe("No final result yet · 20 proposals · shade: YES price");
    expect(boxes(c).map((b) => b?.replace(/\d+$/, ""))).toEqual(["Market ≥ 50% · no result yet", "Market < 50% · no result yet"]);
    expect(squares(c)).toBe(20);
    expect(c.querySelector(".dp-cg .is-right, .dp-cg .is-miss")).toBeNull();
    expect(c.querySelector(".dp-cg-b")?.getAttribute("aria-label")).toMatch(/ yes, no result yet\. Show/);
    expect(c.querySelector<HTMLElement>("#dp-view")?.hidden).toBe(true);
    expect(text(c, "#dp-tree") + text(c, "#dp-split") + text(c, "#dp-jury")).not.toMatch(/funded|called right|right side|null|NaN/);
  });

  it("with some results, counts only those", async () => {
    const c = await page(id, yesNo(key, 3), "?view=calls");
    const right = [...c.querySelectorAll(".dp-cg .is-right .dp-cg-b")].length;
    expect(text(c, "#dp-split-h")).toBe("The market's call against the vote.");
    expect(text(c, ".dp-sec-line")).toBe(`${right} of the 3 with a result called right at 50% · 17 without a result yet · shade: YES price`);
    expect(c.querySelectorAll(".dp-cg .is-right .dp-cg-b, .dp-cg .is-miss .dp-cg-b")).toHaveLength(3);
    expect(boxes(c)).toHaveLength(6);
    expect(squares(c)).toBe(20);
    // The Calls view: this contest's own figures, and only the three
    expect(text(c, ".dp-calls .dv-sum")).toMatch(new RegExp(`^Called ${right} of 3 right at the 50% line · Brier 0\\.\\d{2} over the final prices \\(0 is perfect, always saying 50% gives 0\\.25\\)\\. 17 without a result yet are left out\\.$`));
    expect(text(c, ".dp-calls-plot")).not.toMatch(/null|NaN/);
    if (id === "zcash") expect(text(c, ".dp-acc")).toMatch(new RegExp(`^${right} of 3 proposals .* Brier score 0\\.\\d{2} over the final prices \\(0 is perfect, always saying 50% gives 0\\.25\\)\\.$`));
  });

  it("with every result, reads as it always did", async () => {
    const c = await page(id, yesNo(key, 20), "?view=calls");
    const right = [...c.querySelectorAll(".dp-cg .is-right .dp-cg-b")].length;
    expect(text(c, ".dp-sec-line")).toBe(`${right} of 20 proposals called right at 50% · shade: final YES price`);
    expect(boxes(c)).toHaveLength(4);
    expect(text(c, ".dp-calls .dv-sum")).toMatch(new RegExp(`^Called ${right} of 20 right at the 50% line · Brier 0\\.\\d{2} over the final prices \\(0 is perfect, always saying 50% gives 0\\.25\\)\\.$`));
  });
});

describe("the ballot", () => {
  it("without a result, calls no option lost", async () => {
    const c = await page("zcash-nu7", ballot(0));
    expect(text(c, ".dp-sec-line")).toBe("No final result yet · 5 questions · price per option");
    expect(c.querySelector(".dp-bal-seg")?.getAttribute("aria-label")).toMatch(/no result yet$/);
    expect(c.querySelector("#dp-split")?.innerHTML + text(c, "#dp-tree")).not.toMatch(/\blost\b|\bwon\b|null/);
    expect(c.querySelector<HTMLElement>("#dp-view")?.hidden).toBe(true);
  });

  it("with some results, counts only those", async () => {
    const c = await page("zcash-nu7", ballot(2), "?view=calls");
    expect(text(c, ".dp-sec-line")).toBe("3 without a final result yet · 5 questions · price per option");
    expect(text(c, ".dp-calls .dv-sum")).toMatch(/^The favourite won \d of 2 questions\. 3 without a result yet are left out\.$/);
    expect(text(c, "#dp-tree")).not.toMatch(/null/);
  });

  it("with every result, reads as it always did", async () => {
    const c = await page("zcash-nu7", ballot(5), "?view=calls");
    expect(text(c, ".dp-sec-line")).toBe("5 questions · final price per option");
    expect(text(c, ".dp-calls .dv-sum")).toMatch(/^The favourite won \d of 5 questions\.$/);
  });
});

it.each(CONTESTS.map((c) => c.id))("%s shows no score, winner or jury before anything has paid out", async (id) => {
  const c = await page(id, unpaid());
  c.querySelector("#dp-tree .dp-beyond")?.remove(); // the source line names what the figures are, for a contest long settled
  const shown = text(c, "#dp-split") + text(c, "#dp-tree") + text(c, "#dp-jury");
  expect(shown).not.toMatch(/called right|right side of 50%|\bfunded\b|favourite (won|lost)|jury weight|null|NaN/);
  expect(c.querySelector<HTMLElement>("#dp-view")?.hidden).toBe(true);
});
