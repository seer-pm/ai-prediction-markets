/**
 * What the CSV window says of a file is what a run trades: the site's own templates and mixed spellings, through
 * the real file step and the real rows of a run (`readRows`).
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Row {
  hasPrediction: boolean;
  repo?: string;
  project?: string;
  predictedOriginality?: number | null;
  predictedProbability?: number | null;
}
interface Window {
  csv: { filePanel: ReactNode; loadedCount: number };
  blockedReason?: string;
  readRows: () => Promise<Row[]>;
}
const shown = vi.hoisted(() => ({ window: undefined as unknown }));
const Stand = (props: Window) => {
  shown.window = props;
  return <div data-testid="window">{props.csv.filePanel}</div>;
};
vi.mock("@/components/trade/OriginalityTradingInterface", () => ({ OriginalityTradingInterface: (p: Window) => <Stand {...p} /> }));
vi.mock("@/components/trade/ZcashTradingInterface", () => ({ ZcashTradingInterface: (p: Window) => <Stand {...p} /> }));
vi.mock("wagmi", async (real) => ({
  ...(await real<object>()),
  useAccount: () => ({ address: undefined, isConnected: false }),
}));
vi.mock("@/hooks/useTokensBalances", async (real) => ({
  ...(await real<object>()),
  readBalancesForRun: async () => undefined,
}));

import { TooltipProvider } from "@/components/ui";
import { ContestProvider } from "@/components/contest/ContestContext";
import { queryClient } from "@/config/queryClient";
import raw from "@/infofi/live/__fixtures__/deep-raw-2026-12-10.json";
import { ORIGINALITY_ROUND_3 } from "@/utils/originalityRounds";
import { sampleOriginalityPredictions } from "@/utils/sampleOriginalityPredictions";
import { ZCASH_ROUNDS } from "@/utils/zcashRounds";
import { OriginalityR3Markets } from "./OriginalityMarkets";
import { ZcashQ4Markets } from "./ZcashMarkets";

/** The live answer for a whole contest: every name of it on a copy of one market of the trimmed read */
const whole = (data: { marketsData: object; markets: { id: string }[] }, names: string[]) => {
  const like = Object.values(data.marketsData)[0] as { id: string };
  const market = data.markets.find(({ id }) => id === like.id)!;
  const id = (i: number) => `0x${(i + 1).toString(16).padStart(40, "0")}`;
  return {
    ...data,
    marketsData: Object.fromEntries(names.map((name, i) => [name, { ...like, id: id(i) }])),
    markets: names.map((_, i) => ({ ...market, id: id(i) })),
  };
};
// As the contest writes them, capitals and all
const REPOS = sampleOriginalityPredictions.map(({ repo }) => repo.replace("https://github.com/", ""));
const TITLES = ZCASH_ROUNDS["zcash-q4"].markets.map(({ title }) => title);
const answers: Record<string, unknown> = {
  "get-originality-r3-v3-markets-data": whole(raw.round3 as never, REPOS),
  "get-zcash-markets-data": whole(raw.zcashQ4 as never, TITLES),
};

let saved: Blob | undefined;
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  saved = undefined;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string | Request) => {
    const name = String(url instanceof Request ? url.url : url).split("/functions/")[1]?.split("?")[0];
    return name in answers ? Response.json(answers[name]) : Response.json({}, { status: 500 });
  });
  URL.createObjectURL = (blob: Blob | MediaSource) => ((saved = blob as Blob), "blob:template");
  URL.revokeObjectURL = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const textOf = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
const open = async (Tab: ComponentType, contestId: string, total: number) => {
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ContestProvider finished={false} contestId={contestId}>
          <Tab />
        </ContestProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(async () => expect(await rows()).toHaveLength(total));
};
const rows = () => (shown.window as Window).readRows();
const load = async (text: string) => {
  const input = screen.getByTestId("window").querySelector("input[type=file]")!;
  await act(async () => void fireEvent.change(input, { target: { files: [new File([text], "mine.csv", { type: "text/csv" })] } }));
  await waitFor(() => expect(document.querySelector(".dp-read")).toBeTruthy());
};
const said = () => [...document.querySelectorAll(".dp-read li")].map((li) => li.textContent);
/** What a run would act on: name and number */
const traded = async () =>
  (await rows()).filter((row) => row.hasPrediction).map((row) => [row.repo ?? row.project, row.predictedOriginality ?? row.predictedProbability]);

describe.each([
  ["Round 3", OriginalityR3Markets, "round3", REPOS, "repositories"],
  ["Zcash Q4", ZcashQ4Markets, "zcash-q4", TITLES, "proposals"],
] as const)("%s", (_, Tab, id, names, many) => {
  it("its own CSV template: every row is read, and every row is what a run trades", async () => {
    await open(Tab, id, names.length);
    fireEvent.click(screen.getByRole("button", { name: "CSV template" }));
    await load(await textOf(saved!));
    expect((await traded()).map(([name]) => name).sort()).toEqual([...names].sort());
    expect(said()).toEqual([`${names.length} predictions read of ${names.length} ${many}`]);
    expect((shown.window as Window).csv.loadedCount).toBe(names.length);
  });
});

it("Round 3: one repository is the same one however the file writes it, in the message and in the trade", async () => {
  await open(OriginalityR3Markets, "round3", REPOS.length);
  const capital = REPOS.find((repo) => repo !== repo.toLowerCase())!;
  const [a, b, c, d, e] = REPOS.filter((repo) => repo !== capital);
  await load(
    [
      "repo,originality",
      `http://github.com/${a},0.11`,
      `https://github.com/${b}/,0.12`,
      `HTTPS://GitHub.com/${c.toUpperCase()},0.13`,
      `https://www.github.com/${d},0.14`,
      `${e},0.15`,
      `${capital.toLowerCase()},0.16`,
      "https://github.com/not/here,0.5",
      `${REPOS.at(-1)},`,
    ].join("\n"),
  );
  expect(new Map((await traded()) as [string, number][])).toEqual(
    new Map([[a, 0.11], [b, 0.12], [c, 0.13], [d, 0.14], [e, 0.15], [capital, 0.16]]),
  );
  expect(said()).toEqual([
    `6 predictions read of ${REPOS.length} repositories`,
    "1 row skipped: no originality in it",
    "1 row skipped: not a repository of this contest (https://github.com/not/here)",
    `${REPOS.length - 6} repositories without a prediction: not traded`,
  ]);
  // The upload box, the button at the top and the window's second step count the same six
  expect((shown.window as Window).csv.loadedCount).toBe(6);
  expect(screen.getByTestId("window").textContent).toContain("6 predictions loaded");
});

it("Round 3: rows kept in the browser by the version before are read by the same rule, one written twice as one", async () => {
  const [a, b] = REPOS;
  const row = (repo: string, originality: number) => ({ repo, originality });
  localStorage.setItem(ORIGINALITY_ROUND_3.predictionsStorageKey, JSON.stringify([row(`https://github.com/${a}`, 0.2), row(a, 0.3), row(`${b}/`, 0.4)]));
  await open(OriginalityR3Markets, "round3", REPOS.length);
  await waitFor(() => expect(said()[0]).toBe(`2 predictions read of ${REPOS.length} repositories`));
  expect(new Map((await traded()) as [string, number][])).toEqual(new Map([[a, 0.3], [b, 0.4]]));
});

it("Round 3: a repository written twice in two ways stops the file", async () => {
  await open(OriginalityR3Markets, "round3", REPOS.length);
  const text = `repo,originality\nhttps://github.com/${REPOS[0]},0.2\n${REPOS[0].toUpperCase()}/,0.3\n`;
  const input = screen.getByTestId("window").querySelector("input[type=file]")!;
  await act(async () => void fireEvent.change(input, { target: { files: [new File([text], "twice.csv")] } }));
  await waitFor(() => expect(screen.getByTestId("window").textContent).toContain("Row 3: Duplicate repository"));
  expect(await traded()).toEqual([]);
});

it("Round 3: a file with none of its repositories trades nothing, and doesn't say that it matches the market", async () => {
  await open(OriginalityR3Markets, "round3", REPOS.length);
  await load("repo,originality\nnot/here,0.5\n");
  expect(await traded()).toEqual([]);
  expect(said()[0]).toBe(`0 predictions read of ${REPOS.length} repositories`);
  expect((shown.window as Window).csv.loadedCount).toBe(0);
  expect((shown.window as Window).blockedReason).toBe("Upload a predictions CSV first.");
});
