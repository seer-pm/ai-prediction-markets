/**
 * Every row of every contest page opens its own market on Seer, at its own outcome. A new contest in
 * DEEP_CONTESTS fails here until its rows carry a `seer` (src/infofi/live/build.ts) and the fixture
 * has its data: the contest page must never send its readers to Seer's list to search again.
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PickedOutcome } from "@/components/trade/OutcomeTrade";
import { contestChainId, DEEP_CONTESTS, type Contest } from "@/utils/contests";
import { seerMarketUrl } from "@/utils/seerLinks";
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
// The Buy/Sell box: only which outcome the page hands it
vi.mock("@/components/trade/LimitOrders", () => ({ LimitOrders: () => null }));
vi.mock("@/components/trade/CardWallet", () => ({ CardWallet: () => null }));
vi.mock("@/components/trade/OutcomeFacts", () => ({ OutcomeFacts: () => null }));
vi.mock("@/hooks/useTradeMarket", () => ({
  useTradeMarket: (ref?: object) => ({ data: ref && { isConditional: false, isSettled: false, outcomes: [] }, isLoading: false }),
}));
vi.mock("@/components/trade/OutcomeTrade", () => ({
  OutcomeTrade: ({ picked }: { picked: PickedOutcome }) => <i data-box={seerMarketUrl(picked.seer)}>{picked.name}</i>,
}));

import { DeepContestPage } from "./DeepContestPage";

const raw = fixture as unknown as DeepRaw;
const lc = (s: string) => s.toLowerCase();

/** Contest pages only: the incorrect set has none (see `incorrect`) */
const CONTESTS = (DEEP_CONTESTS as readonly Contest[]).filter((c) => !c.incorrect);

/** Several outcomes to pick from in one market: no Buy/Sell box */
const NO_BOX = ["round1", "octant", "round2", "round3", "round2-l1", "round2-l2"];

async function page(id: string, finished = false) {
  env.data = buildDeepLive(raw);
  const { container } = render(
    <DeepContestPage contestId={id} finished={finished} Component={() => null} active navigate={() => {}} />,
  );
  await waitFor(() => expect(container.querySelector("#dp-tree .dp-br")).toBeTruthy());
  container.querySelector<HTMLButtonElement>("#dp-tree [data-more]")?.click();
  return container;
}
const parse = (a: Element | null) => {
  const m = /^https:\/\/app\.seer\.pm\/markets\/(\d+)\/(0x[0-9a-f]{40})\?outcome=(\d+)$/.exec(a?.getAttribute("href") ?? "");
  return m && { chain: Number(m[1]), market: m[2], outcome: Number(m[3]) };
};

afterEach(() => {
  cleanup();
  env.data = null;
});

describe("direct links to Seer", () => {
  it.each(CONTESTS.map((c) => c.id))("%s: every row links to its own market and outcome", async (id) => {
    const container = await page(id);
    const rows = [...container.querySelectorAll("#dp-tree .dp-li")];
    expect(rows.length).toBeGreaterThan(0);
    const links = rows.map((row) => parse(row.querySelector("a.dp-seer")));
    const missing = rows.filter((_, i) => !links[i]).map((row) => row.querySelector(".dp-nm")?.getAttribute("title"));
    expect(missing, "rows with no direct Seer link").toEqual([]);
    expect(links.every((l) => l!.chain === contestChainId(id))).toBe(true);
    // No two rows open the same place, so none points at another's
    expect(new Set(links.map((l) => `${l!.market}/${l!.outcome}`)).size).toBe(rows.length);
  });

  it.each(CONTESTS.map((c) => c.id))("%s: the trade card follows the picked row", async (id) => {
    const container = await page(id);
    const rows = [...container.querySelectorAll("#dp-tree .dp-li")];
    for (const row of [rows[0], rows[rows.length - 1]]) {
      row.querySelector<HTMLButtonElement>(".dp-br")!.click();
      const card = container.querySelector(".dp-trade-seer");
      expect(card?.textContent).not.toMatch(/Find these markets/);
      expect(card?.getAttribute("href")).toBe(row.querySelector("a.dp-seer")!.getAttribute("href"));
      // The Buy/Sell box is there for separate markets only, and trades that same outcome
      if (NO_BOX.includes(id)) {
        expect(container.querySelector("[data-box]")).toBeNull();
        continue;
      }
      await waitFor(() => expect(container.querySelector("[data-box]")?.getAttribute("data-box")).toBe(card!.getAttribute("href")));
      expect(card!.textContent).toContain(container.querySelector("[data-box]")!.textContent);
    }
  });

  it("a finished contest has no Buy/Sell box", async () => {
    expect((await page("zcash-q4", true)).querySelector("[data-box]")).toBeNull();
    cleanup();
    expect((await page("zcash-q4")).querySelector("[data-box]")).toBeTruthy();
  });

  // The outcome's place on chain, not on screen: rows are sorted and leave outcomes out ("Invalid")
  const nameOf = (li: Element) => li.querySelector(".dp-nm")!.getAttribute("title")!;
  const read = async (id: string) =>
    [...(await page(id)).querySelectorAll("#dp-tree .dp-li")].map((li) => ({ name: nameOf(li), flag: li.querySelector(".dp-flag")?.textContent, ...parse(li.querySelector("a.dp-seer"))! }));

  it.each([
    ["octant", raw.octant!.marketsData, raw.octant!.wrappedTokens],
    ["round1", raw.round1!.marketsData, raw.round1!.wrappedTokens],
    ["round2-l1", raw.l1!.marketsData, raw.l1!.parentMarket.wrappedTokens],
  ] as const)("%s: the outcome is the row's own token", async (id, data, tokens) => {
    for (const r of await read(id))
      expect(lc(tokens[r.outcome]), r.name).toBe(lc((data as Record<string, { id: string }>)[r.name].id));
  });

  it("round2-l2: the outcome is the dependency the row names", async () => {
    for (const r of await read("round2-l2")) {
      const market = raw.l2!.markets.find((m) => lc(m.id) === r.market)!;
      expect(market.outcomes[r.outcome].split("/").pop(), r.name).toBe(r.flag!.split("/").pop());
    }
  });

  it("zcash-nu7: the outcome is the favourite the row names", async () => {
    for (const r of await read("zcash-nu7")) {
      const market = raw.nu7!.markets.find((m) => lc(m.id) === r.market)!;
      expect(`${market.topic}: ${market.outcomes[r.outcome]}`).toBe(r.name);
    }
  });

  it.each(["round3", "round2"] as const)("%s: each repository opens its own market at UP", async (id) => {
    for (const r of await read(id)) {
      expect(r.market, r.name).toBe(lc(raw[id]!.marketsData[r.name].id));
      expect(r.outcome).toBe(1); // [DOWN, UP, Invalid]
    }
  });

  it.each([
    ["zcash", raw.zcash],
    ["zcash-q4", raw.zcashQ4],
  ] as const)("%s: each proposal opens its own market at YES", async (id, data) => {
    for (const r of await read(id)) {
      expect(r.market, r.name).toBe(lc(data!.marketsData[r.name].id));
      expect(r.outcome).toBe(0); // [Yes, No, Invalid]
    }
  });
});
