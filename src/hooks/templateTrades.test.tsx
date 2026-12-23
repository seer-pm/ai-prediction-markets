/**
 * Every contest's "CSV template" (deep.js exampleText), through the contest's own parser and its own rows: each row
 * of it is one that a run would act on. A name matched one way on the page and another way in the trade fails here.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// jsdom has no matchMedia, and the winner's ui.js reads it as it loads
vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});
vi.mock("wagmi", async (real) => ({ ...(await real<object>()), useAccount: () => ({ address: undefined, isConnected: false }) }));

import { queryClient } from "@/config/queryClient";
import { listeners, makeDeep } from "@/infofi/deepRuntime";
import raw from "@/infofi/live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "@/infofi/live/build";
import type { DeepRaw } from "@/infofi/live/sources";
import { parseCSV, parseL2CSV, parseOctantCSV, parseOriginalityCSV, parseZcashCSV, parseZcashNu7CSV } from "@/utils/csvParser";
import { ORIGINALITY_ROUND_2, ORIGINALITY_ROUND_3 } from "@/utils/originalityRounds";
import { useProcessL1Predictions } from "./useProcessL1Predictions";
import { useProcessL2Predictions } from "./useProcessL2Predictions";
import { useProcessOctantPredictions } from "./useProcessOctantPredictions";
import { useProcessOriginalityPredictions } from "./useProcessOriginalityPredictions";
import { useProcessZcashNu7Predictions } from "./useProcessZcashNu7Predictions";
import { useProcessZcashPredictions } from "./useProcessZcashPredictions";

// The trimmed read left out this ended contest's tokens and pools: only its names matter here
const l2 = {
  marketsData: Object.fromEntries(Object.entries(raw.l2.marketsData).map(([repo, one]) => [repo, { ...one, pools: one.prices.map(() => null) }])),
  markets: raw.l2.markets.map((market) => ({ ...market, wrappedTokens: market.outcomes.map((_, i) => `0x${i}`) })),
};
const answers: Record<string, unknown> = {
  "get-l1-markets-data": raw.l1,
  "get-l2-markets-data": l2,
  "get-originality-markets-data": raw.round2,
  "get-originality-r3-v3-markets-data": raw.round3,
  "get-octant-markets-data": raw.octant,
  "get-zcash-nu7-markets-data": raw.nu7,
};
const NONE = {};
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

beforeEach(() => {
  queryClient.clear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string) => {
    const name = String(url).split("/functions/")[1] ?? "";
    if (name.startsWith("get-zcash-markets-data")) return Response.json(name.includes("q4") ? raw.zcashQ4 : raw.zcash);
    return Response.json(answers[name.split("?")[0]] ?? NONE);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Use = (text: string) => { sent: unknown[]; use: () => { data?: unknown } };
const CONTESTS: Record<string, Use> = {
  "round2-l1": (text) => { const sent = parseCSV(text); return { sent, use: () => useProcessL1Predictions(sent) }; },
  "round2-l2": (text) => { const sent = parseL2CSV(text); return { sent, use: () => useProcessL2Predictions(sent) }; },
  round2: (text) => { const sent = parseOriginalityCSV(text); return { sent, use: () => useProcessOriginalityPredictions(sent, ORIGINALITY_ROUND_2) }; },
  round3: (text) => { const sent = parseOriginalityCSV(text); return { sent, use: () => useProcessOriginalityPredictions(sent, ORIGINALITY_ROUND_3) }; },
  octant: (text) => { const sent = parseOctantCSV(text); return { sent, use: () => useProcessOctantPredictions(sent) }; },
  zcash: (text) => { const sent = parseZcashCSV(text, "zcash"); return { sent, use: () => useProcessZcashPredictions(sent, "zcash") }; },
  "zcash-q4": (text) => { const sent = parseZcashCSV(text, "zcash-q4"); return { sent, use: () => useProcessZcashPredictions(sent, "zcash-q4") }; },
  "zcash-nu7": (text) => { const sent = parseZcashNu7CSV(text); return { sent, use: () => useProcessZcashNu7Predictions(sent) }; },
};

const live = buildDeepLive(raw as unknown as DeepRaw);
const D = makeDeep(document.createElement("div"), "contest", live, undefined, { navigate: () => {}, listen: listeners().listen });

it("covers every contest that takes a file", () => {
  const withCsv = (D.contests as { id: string; csv: unknown }[]).filter((c) => c.csv).map((c) => c.id);
  expect(withCsv.sort()).toEqual(Object.keys(CONTESTS).sort());
});

it.each(Object.keys(CONTESTS))("%s: every row of its template is one that a run acts on", async (id) => {
  const { sent, use } = CONTESTS[id](D.exampleText(D.contest(id)));
  expect(sent.length).toBeGreaterThan(0);
  const { result } = renderHook(use, { wrapper });
  await waitFor(() => expect(result.current.data).toBeTruthy());
  await act(async () => {});
  // One row a target: the L2 rows hold one per dependency, NU7's one per outcome
  const acted = JSON.stringify(result.current.data, (_, v) => (typeof v === "bigint" ? String(v) : v)).split('"hasPrediction":true').length - 1;
  expect(acted).toBe(sent.length);
});
