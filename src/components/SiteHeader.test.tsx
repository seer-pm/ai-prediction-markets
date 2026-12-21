// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SiteHeader } from "./SiteHeader";
import type { View } from "@/utils/views";

/** The header's coloured button: one in the bar, the menu sheet's first item, on the contest at hand */

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2026-12-21T12:00:00Z"), toFake: ["Date"] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = (view: View, contestId?: string) => {
  const navigate = vi.fn();
  render(<SiteHeader view={view} contestId={contestId} navigate={navigate} wallet={null} menuWallet={null} />);
  const bar = within(document.querySelector<HTMLElement>(".sa-actions")!);
  return { navigate, button: () => bar.getByRole("link", { name: "Trade with AI" }) };
};

it("opens the agent side, on the contest on screen when an agent can take part in it", () => {
  const cases: Array<[View, string | undefined, string]> = [
    ["contests", undefined, "/run?with=agent"],
    ["markets", "zcash-q4", "/run?id=zcash-q4&with=agent"],
    ["markets", "round3", "/run?with=agent"],
    ["markets", "octant", "/run?with=agent"],
  ];
  for (const [view, id, href] of cases) {
    const { navigate, button } = show(view, id);
    expect(button().getAttribute("href")).toBe(href);
    expect(button().hasAttribute("aria-current")).toBe(false);
    fireEvent.click(button());
    expect(navigate).toHaveBeenCalledWith(href);
    cleanup();
  }
});

it("drops the contest once it has closed", () => {
  vi.setSystemTime(Date.parse("2026-12-29T20:00:00Z"));
  expect(show("markets", "zcash-q4").button().getAttribute("href")).toBe("/run?with=agent");
});

it("is marked as the current page on the Run page only, and no menu word Run is left", () => {
  expect(show("run").button().getAttribute("aria-current")).toBe("page");
  expect(screen.queryAllByText(/^Run$/)).toEqual([]);
});

it("is the menu's first item, and closes the menu", async () => {
  const { navigate } = show("markets", "zcash-q4");
  fireEvent.click(screen.getByRole("button", { name: "Menu" }));
  const menu = screen.getByRole("dialog");
  const first = within(menu).getAllByRole("link")[0];
  expect([first.textContent, first.getAttribute("href")]).toEqual(["Trade with AI", "/run?id=zcash-q4&with=agent"]);
  fireEvent.click(first);
  expect(navigate).toHaveBeenCalledWith("/run?id=zcash-q4&with=agent");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
