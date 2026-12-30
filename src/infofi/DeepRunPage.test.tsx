/**
 * The Run page: its two ways to take part, kept in the address, and the file. The reader's own file
 * goes along to the contest; the example rows are nobody's predictions.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import raw from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepRaw } from "./live/sources";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
  Element.prototype.scrollIntoView ??= () => {};
});
const env = vi.hoisted(() => ({ data: null as unknown, error: null }));
vi.mock("./useDeepEnv", () => ({ useDeepEnvData: () => env }));
vi.mock("@/components/ReadinessRail", () => ({ ReadinessRail: () => null }));
vi.mock("./RunEndedView", () => ({ RunEndedView: () => <p>ended view</p> }));

import { matchRepos } from "@/utils/repoNames";
import { DeepRunPage } from "./DeepRunPage";

vi.mock("@/utils/contests", async (original) => (await import("@/test/grantsRoundOpen")).grantsRoundOpen(await original()));

// While Zcash Round 2 is open for the agent
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T12:00:00Z") });
  history.replaceState(null, "", "/run");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function runPage() {
  env.data = buildDeepLive(raw as unknown as DeepRaw);
  const open = vi.fn();
  const { container } = render(<DeepRunPage active navigate={() => {}} onOpenContest={open} />);
  const press = (id: string) => container.querySelector<HTMLButtonElement>(id)!.click();
  await waitFor(() => expect(container.querySelectorAll("#rn-contest option").length).toBeGreaterThan(1));
  const contest = container.querySelector<HTMLSelectElement>("#rn-contest")!.value;
  return { container, open, press, contest, example: container.querySelector("#rn-example")!.textContent! };
}

it("hands the reader's file over, as it was read", async () => {
  const { container, open, press, contest, example } = await runPage();
  const input = container.querySelector<HTMLInputElement>("#rn-file")!;
  Object.defineProperty(input, "files", { value: [new File([example], "mine.csv")] });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await waitFor(() => expect(container.querySelector("#rn-result")!.textContent).toMatch(/mine\.csv/));
  press("#rn-to-3");
  press("#rn-go");
  expect(open).toHaveBeenCalledWith(contest, { run: true, file: { name: "mine.csv", text: example } });
  // Another file format is wanted there
  const select = container.querySelector<HTMLSelectElement>("#rn-contest")!;
  select.value = [...select.options].find((o) => o.value !== contest)!.value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  press("#rn-sample");
  press("#rn-to-3");
  press("#rn-go");
  expect(open).toHaveBeenLastCalledWith(select.value, { run: true, file: undefined });
});

it("counts a repository by the same rule as the contest, however the file writes it", async () => {
  const page = await at("/run?id=round3&with=csv");
  const names = Object.keys(raw.round3.marketsData);
  const [a, b, c, d, e] = names;
  const rows = [`http://github.com/${a}`, `https://github.com/${b}/`, `HTTPS://GitHub.com/${c.toUpperCase()}`, `https://www.github.com/${d}`, e, "not/here"];
  Object.defineProperty(page.$("#rn-file"), "files", {
    value: [new File([["repo,originality", ...rows.map((repo) => `${repo},0.5`)].join("\n")], "mixed.csv")],
  });
  fireEvent.change(page.$("#rn-file"));
  await waitFor(() => expect(page.$("#rn-result").textContent).toContain("mixed.csv"));
  const inContest = Object.keys(matchRepos(rows.map((repo) => ({ repo })), names).byRepo).length;
  expect(inContest).toBe(5);
  expect(page.$("#rn-result").textContent).toContain(`${rows.length} rows read, ${inContest} match`);
});

it("hands nothing over for the example rows", async () => {
  const { open, press, contest } = await runPage();
  press("#rn-sample");
  press("#rn-to-3");
  press("#rn-go");
  expect(open).toHaveBeenCalledWith(contest, { run: true, file: undefined });
});

const at = async (address: string) => {
  history.replaceState(null, "", address);
  env.data = buildDeepLive(raw as unknown as DeepRaw);
  const props = { navigate: vi.fn(), onOpenContest: vi.fn() };
  const { container, rerender } = render(<DeepRunPage active {...props} />);
  const $ = <T extends HTMLElement>(q: string) => container.querySelector<T>(q)!;
  await waitFor(() => expect(container.querySelectorAll("#rn-contest option").length).toBeGreaterThan(1));
  return {
    $,
    props,
    /** Draws the page again, as when new prices land or another page is shown */
    draw: (active = true) => act(async () => rerender(<DeepRunPage active={active} {...props} />)),
    contest: () => $<HTMLSelectElement>("#rn-contest").value,
    pick: (id: string) => fireEvent.change($("#rn-contest"), { target: { value: id } }),
    way: () => ($("#rn-with-agent").hidden ? "" : "agent") + ($("#rn-with-csv").hidden ? "" : "csv"),
    upload: async (name: string) => {
      const text = $("#rn-example").textContent!;
      Object.defineProperty($("#rn-file"), "files", { configurable: true, value: [new File([text], name)] });
      fireEvent.change($("#rn-file"));
      await waitFor(() => expect($("#rn-result").textContent).toContain(name));
      return text;
    },
  };
};
const tab = (name: RegExp) => screen.getByRole("tab", { name });

it.each([
  ["/run", "zcash-q4", "agent"],
  ["/run?id=zcash-q4", "zcash-q4", "agent"],
  ["/run?id=round3", "round3", "agent"],
  ["/run?id=zcash-q4&with=csv", "zcash-q4", "csv"],
  ["/run?id=round3&with=csv", "round3", "csv"],
  ["/run?id=zcash-q4&with=nonsense", "zcash-q4", "agent"],
])("%s opens %s with the %s way", async (address, id, way) => {
  const page = await at(address);
  expect([page.contest(), page.way()]).toEqual([id, way]);
  expect(tab(/Use your AI agent/).getAttribute("aria-selected")).toBe(String(way === "agent"));
});

it("keeps the choice and the contest in the address", async () => {
  const page = await at("/run?id=zcash-q4");
  const select = page.$("#rn-contest");
  fireEvent.click(tab(/Upload a file/));
  expect([page.way(), location.search]).toEqual(["csv", "?id=zcash-q4&with=csv"]);
  fireEvent.keyDown(tab(/Upload a file/), { key: "ArrowLeft" });
  expect([page.way(), location.search]).toEqual(["agent", "?id=zcash-q4&with=agent"]);
  expect(document.activeElement).toBe(tab(/Use your AI agent/));
  // The way stays with another contest the agent can join too
  page.pick("round3");
  expect([page.contest(), page.way(), location.search]).toEqual(["round3", "agent", "?id=round3&with=agent"]);
  page.pick("zcash-q4");
  expect([page.contest(), page.way(), location.search]).toEqual(["zcash-q4", "agent", "?id=zcash-q4&with=agent"]);
  // None of it drew the page anew, which would drop the select's focus
  expect(page.$("#rn-contest")).toBe(select);
});

it("one the agent can't join any more opens the upload, and going back opens the agent's way again", async () => {
  vi.setSystemTime(new Date("2026-12-29T20:00:00Z"));
  const page = await at("/run?id=round3&with=agent");
  page.pick("zcash-q4");
  expect([page.contest(), page.way(), location.search]).toEqual(["zcash-q4", "csv", "?id=zcash-q4"]);
  page.pick("round3");
  expect([page.contest(), page.way(), location.search]).toEqual(["round3", "agent", "?id=round3"]);
});

it("a chosen file survives switching ways and new prices landing in between", async () => {
  const page = await at("/run?id=zcash-q4&with=csv");
  const text = await page.upload("mine.csv");
  fireEvent.click(page.$("#rn-to-3"));
  fireEvent.click(tab(/Use your AI agent/));
  env.data = buildDeepLive(raw as unknown as DeepRaw); // new prices: deep.js draws again
  const before = page.$("#rn-file");
  await page.draw();
  expect(page.$("#rn-file")).not.toBe(before);
  // ... and once more while another page is on screen
  env.data = buildDeepLive(raw as unknown as DeepRaw);
  history.replaceState(null, "", "/leaderboard");
  await page.draw(false);
  history.replaceState(null, "", "/run?id=zcash-q4&with=csv");
  await page.draw();
  expect(page.way()).toBe("csv");
  expect(page.$("#rn-result").textContent).toContain("mine.csv");
  page.$("#rn-go").click();
  expect(page.props.onOpenContest).toHaveBeenLastCalledWith("zcash-q4", { run: true, file: { name: "mine.csv", text } });
  // Another contest wants another file
  page.pick("round3");
  page.pick("zcash-q4");
  expect(page.$("#rn-result").textContent).toBe("");
});

it("a link back to the contest it was opened with is followed", async () => {
  const page = await at("/run?id=round3");
  page.pick("zcash-q4");
  history.replaceState(null, "", "/contests/round3");
  await page.draw(false);
  history.replaceState(null, "", "/run?id=round3");
  await page.draw();
  expect([page.contest(), page.way()]).toEqual(["round3", "agent"]);
});

it("an ended contest shows neither way, only its ended view", async () => {
  const page = await at("/run?id=octant&with=agent");
  expect(screen.queryAllByRole("tab")).toEqual([]);
  expect(page.$("#rn-with-csv").hidden).toBe(true);
  expect(screen.getByText("ended view")).toBeTruthy();
  page.pick("zcash-q4");
  expect(page.way()).toBe("agent");
});

it("the agent's way is there before the prices are, and stays put when they land", async () => {
  history.replaceState(null, "", "/run?id=zcash-q4");
  env.data = null;
  const props = { navigate: vi.fn(), onOpenContest: vi.fn() };
  const { rerender } = render(<DeepRunPage active {...props} />);
  const copy = screen.getByRole("button", { name: "Copy message" });
  env.data = buildDeepLive(raw as unknown as DeepRaw);
  await act(async () => rerender(<DeepRunPage active {...props} />));
  expect(screen.getByRole("button", { name: "Copy message" })).toBe(copy);
});
