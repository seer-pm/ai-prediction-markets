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
  return { navigate, button: () => bar.getByRole("link", { name: "Use your agent" }) };
};

it("opens the agent side, on the contest on screen when an agent can take part in it", () => {
  const cases: Array<[View, string | undefined, string]> = [
    ["contests", undefined, "/run?with=agent"],
    ["markets", "zcash-q4", "/run?id=zcash-q4&with=agent"],
    ["markets", "round3", "/run?id=round3&with=agent"],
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

it("keeps every link through a redraw, so a press that spans one still opens the page", () => {
  const first = vi.fn();
  const later = vi.fn();
  const header = (navigate: typeof first, wallet: string) => (
    <SiteHeader view="markets" contestId="zcash-q4" navigate={navigate} wallet={wallet} menuWallet={null} />
  );
  const { rerender } = render(header(first, "Connect wallet"));
  const links = [...document.querySelectorAll(".sa-top a")];
  expect(links.length).toBeGreaterThan(4);
  rerender(header(later, "0x1234"));
  expect([...document.querySelectorAll(".sa-top a")].every((link, i) => link === links[i])).toBe(true);
  fireEvent.click(links.find((link) => link.className === "dp-tw")!);
  expect([first.mock.calls, later.mock.calls]).toEqual([[], [["/run?id=zcash-q4&with=agent"]]]);
});

it("is the menu's first item, and closes the menu", async () => {
  const { navigate } = show("markets", "zcash-q4");
  fireEvent.click(screen.getByRole("button", { name: "Menu" }));
  const menu = screen.getByRole("dialog");
  const first = within(menu).getAllByRole("link")[0];
  expect([first.textContent, first.getAttribute("href")]).toEqual(["Use your agent", "/run?id=zcash-q4&with=agent"]);
  fireEvent.click(first);
  expect(navigate).toHaveBeenCalledWith("/run?id=zcash-q4&with=agent");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("marks Ended contests, not Contests, on a closed contest's page", () => {
  const marked = (view: View, contestId?: string) => {
    show(view, contestId);
    const current = [...document.querySelectorAll(".sa-nav a[aria-current]")].map((a) => a.textContent);
    cleanup();
    return current;
  };
  expect(marked("contests")).toEqual(["Contests"]);
  expect(marked("ended")).toEqual(["Ended contests"]);
  expect(marked("markets", "round3")).toEqual(["Contests"]);
  expect(marked("markets", "octant")).toEqual(["Ended contests"]);
  show("contests");
  expect(document.querySelector('.sa-nav a[href="/ended"]')!.textContent).toBe("Ended contests");
});
