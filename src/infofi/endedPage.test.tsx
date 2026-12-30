// @vitest-environment jsdom
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import raw from "./live/__fixtures__/deep-raw-2026-12-10.json";
import { buildDeepLive } from "./live/build";
import type { DeepRaw } from "./live/sources";
import { routeFromLocation, useInAppLinks } from "@/components/siteRoute";
import { TAB_CONTESTS } from "@/utils/contests";
import { movedPath, namesAPlace, viewFromPath } from "@/utils/views";

vi.hoisted(() => {
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList);
});

import { DeepEndedPage } from "./DeepEndedPage";
import { DeepIndexPage } from "./DeepIndexPage";

const live = () => buildDeepLive(raw as unknown as DeepRaw);
const ended = TAB_CONTESTS.filter((c) => c.finished).map((c) => `/contests/${c.id}`);
const open = TAB_CONTESTS.filter((c) => !c.finished).map((c) => `/contests/${c.id}`);
const cards = (el: Element, list: string) =>
  [...el.querySelectorAll(`${list} a.dp-card-a`)].map((a) => a.getAttribute("href"));

afterEach(() => {
  cleanup();
  vi.doUnmock("@/utils/endedContests");
  vi.resetModules();
  window.history.replaceState(null, "", "/");
});

describe("the Ended contests page and the start page", () => {
  it("show each contest on one of them, by whether it has closed", async () => {
    const past = render(<DeepEndedPage data={live()} error={null} navigate={() => {}} />).container;
    await waitFor(() => expect(cards(past, "#dp-cards").length).toBeGreaterThan(0));
    expect(cards(past, "#dp-cards").sort()).toEqual([...ended].sort());
    expect(past.querySelector("h1")!.textContent).toBe("Ended contests.");
    expect(past.querySelector("#dp-map")).toBeTruthy();
    expect(past.querySelector("#dp-cal")).toBeTruthy();
    for (const start of ["#dp-cards-live", "#dp-ft", "#dp-lb", "#dp-run"]) expect(past.querySelector(start)).toBeNull();
    cleanup();

    const front = render(<DeepIndexPage data={live()} error={null} navigate={() => {}} />).container;
    await waitFor(() => expect(cards(front, "#dp-cards-live").length).toBeGreaterThan(0));
    expect(cards(front, "#dp-cards-live").sort()).toEqual([...open].sort());
    for (const past of ["#dp-cards", "#dp-ix-contests", "#dp-map", "#dp-cal", "#dp-lb-line"])
      expect(front.querySelector(past)).toBeNull();
    expect(front.querySelector('[aria-label="Ended contests"]')).toBeNull();
    expect(front.querySelector(".dp-nolive")).toBeNull();
  });

  it("says where to go from a start page with no contest open", async () => {
    vi.resetModules();
    vi.doMock("@/utils/endedContests", () => ({ hasLiveContest: () => false }));
    const { DeepIndexPage: Quiet } = await import("./DeepIndexPage");
    const { container } = render(<Quiet data={null} error={null} navigate={() => {}} />);
    const note = container.querySelector(".dp-nolive")!;
    expect(note.textContent).toContain("No contest is open for trading right now.");
    expect(note.querySelector("a")!.getAttribute("href")).toBe("/ended");
  });
});

describe("links to where the ended contests used to be", () => {
  const at = (href: string) => new URL(href, "https://deep.seer.pm");

  it("go to their page", () => {
    expect(movedPath(at("/?view=map"))).toBe("/ended?view=map");
    expect(movedPath(at("/#dp-ix-contests"))).toBe("/ended");
    for (const stays of ["/", "/?repo=ethereum/go-ethereum", "/contests/octant", "/contests", "/run?view=map"])
      expect(movedPath(at(stays))).toBeNull();
    expect(viewFromPath("/ended/")).toBe("ended");
  });

  it("keep the place they name: the page is not then taken to its top", () => {
    for (const place of ["/ended?view=map", "/?repo=ethereum/go-ethereum"]) expect(namesAPlace(at(place))).toBe(true);
    for (const top of ["/", "/ended", "/run?repo=x", "/contests/round1?view=map"]) expect(namesAPlace(at(top))).toBe(false);
  });

  it("when opened directly, with the address put right", () => {
    window.history.replaceState(null, "", "/?view=map");
    expect(routeFromLocation().view).toBe("ended");
    expect(window.location.pathname + window.location.search).toBe("/ended?view=map");
    window.history.replaceState(null, "", "/#dp-ix-contests");
    expect(routeFromLocation().view).toBe("ended");
    expect(window.location.pathname + window.location.hash).toBe("/ended");
  });

  it("when clicked inside the app", () => {
    const show = vi.fn();
    renderHook(() => useInAppLinks(show));
    const a = document.body.appendChild(document.createElement("a"));
    a.href = "/?view=map";
    a.click();
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ view: "ended" }));
    expect(window.location.pathname + window.location.search).toBe("/ended?view=map");
    a.href = "/ended";
    a.click();
    expect(window.location.pathname).toBe("/ended");
    a.remove();
  });
});
