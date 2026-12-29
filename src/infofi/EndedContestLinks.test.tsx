// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DeepIndexPage } from "./DeepIndexPage";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});

afterEach(() => {
  cleanup();
  vi.doUnmock("@/utils/contests");
  vi.resetModules();
});

const links = () =>
  [...screen.getByRole("navigation", { name: "Ended contests" }).querySelectorAll("a")].map((a) => [
    a.textContent,
    a.getAttribute("href"),
  ]);

it("names every ended contest on the start page, in the list's order, before any data", () => {
  render(<DeepIndexPage data={null} error={null} navigate={() => {}} />);
  expect(links()).toEqual([
    ["Zcash · NU7", "/contests/zcash-nu7"],
    ["Zcash · Grants", "/contests/zcash"],
    ["Octant", "/contests/octant"],
    ["Round 2 · L2", "/contests/round2-l2"],
    ["Round 2 · L1", "/contests/round2-l1"],
    ["Round 2 · Originality", "/contests/round2"],
    ["Round 1", "/contests/round1"],
  ]);
});

it("takes a newly ended contest from the list by itself, and leaves out live ones", async () => {
  vi.resetModules();
  vi.doMock("@/utils/contests", () => ({
    TAB_CONTESTS: [
      { id: "next", label: "Next", finished: false },
      { id: "newest", label: "Newest", finished: true },
      { id: "older", label: "Older", finished: true },
    ],
  }));
  const { EndedContestLinks } = await import("./EndedContestLinks");
  render(<EndedContestLinks />);
  expect(links()).toEqual([
    ["Newest", "/contests/newest"],
    ["Older", "/contests/older"],
  ]);
});
