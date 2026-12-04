import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every contest panel needs a wallet and live data. The workspace is what is under test, so each
// panel is a marker saying which contest it stands for.
vi.mock("./tabs/AiMarkets", () => ({ AiMarkets: () => <div>panel:round1</div> }));
vi.mock("./tabs/L1Markets", () => ({ L1Markets: () => <div>panel:round2-l1</div> }));
vi.mock("./tabs/L2Markets", () => ({ L2Markets: () => <div>panel:round2-l2</div> }));
vi.mock("./tabs/OctantMarkets", () => ({ OctantMarkets: () => <div>panel:octant</div> }));
vi.mock("./tabs/ZcashMarkets", () => ({
  ZcashMarkets: () => <div>panel:zcash</div>,
  ZcashQ4Markets: () => <div>panel:zcash-q4</div>,
}));
vi.mock("./tabs/ZcashNu7Markets", () => ({ ZcashNu7Markets: () => <div>panel:zcash-nu7</div> }));
vi.mock("./tabs/OriginalityMarkets", () => ({
  OriginalityMarkets: () => <div>panel:round2</div>,
  OriginalityR3Markets: () => <div>panel:round3</div>,
  OriginalityR3IncorrectMarkets: () => <div>panel:round3-incorrect</div>,
}));
// Wallet readiness needs wagmi; it has its own behaviour and none of it is under test here.
vi.mock("./ReadinessRail", () => ({ ReadinessRail: () => null }));

import { useContestTabStore } from "@/stores/contestTabStore";
import { Tab } from "./Tab";

const visible = (text: string) => {
  const node = screen.queryByText(text);
  if (!node) return false;
  // Visited panels stay mounted and hidden with `display: none`.
  for (let el: HTMLElement | null = node; el; el = el.parentElement) {
    if (el.style.display === "none") return false;
  }
  return true;
};

beforeEach(() => {
  window.localStorage.clear();
  useContestTabStore.setState({ requestedTab: null });
});
afterEach(cleanup);

describe("Tab (contest workspace)", () => {
  it("opens on the corrected Round 3 when the URL names no contest", () => {
    const onSelect = vi.fn();
    render(<Tab contestId={null} onSelectContest={onSelect} />);
    expect(visible("panel:round3")).toBe(true);
    expect(screen.getByRole("heading", { name: "Round 3 · Originality" })).toBeTruthy();
    // ...and puts that contest in the URL without adding a history entry.
    expect(onSelect).toHaveBeenCalledWith("round3", { replace: true });
  });

  it("opens the contest the URL names", () => {
    render(<Tab contestId="zcash" onSelectContest={vi.fn()} />);
    expect(visible("panel:zcash")).toBe(true);
    expect(screen.getByRole("heading", { name: "Zcash · Grants" })).toBeTruthy();
    expect(screen.getByText("Ended")).toBeTruthy();
  });

  it("does not mention the incorrect set anywhere, switcher included", async () => {
    const { container } = render(<Tab contestId={null} onSelectContest={vi.fn()} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: /Switch contest/ }), {
      button: 0,
      pointerType: "mouse",
    });
    await screen.findByRole("menu");
    expect(document.body.textContent).not.toMatch(/incorrect|withdraw|relaunch/i);
    expect(container.textContent).not.toMatch(/incorrect/i);
    expect(screen.queryByText("panel:round3-incorrect")).toBeNull();
  });

  it("lists the live contests first in the switcher", async () => {
    render(<Tab contestId={null} onSelectContest={vi.fn()} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: /Switch contest/ }), {
      button: 0,
      pointerType: "mouse",
    });
    const items = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(items.slice(0, 2)).toEqual(["Round 3 · Originality", "Zcash · Grants Round 2"]);
  });

  it("falls back to Round 3 for a link to the incorrect set", () => {
    const onSelect = vi.fn();
    render(<Tab contestId="round3-incorrect" onSelectContest={onSelect} />);
    expect(visible("panel:round3")).toBe(true);
    expect(screen.queryByText("panel:round3-incorrect")).toBeNull();
    expect(onSelect).toHaveBeenCalledWith("round3", { replace: true });
  });

  it("falls back to the last contest opened, but never to the incorrect set", () => {
    window.localStorage.setItem("active-contest", JSON.stringify("octant"));
    const { unmount } = render(<Tab contestId={null} onSelectContest={vi.fn()} />);
    expect(visible("panel:octant")).toBe(true);
    unmount();

    window.localStorage.setItem("active-contest", JSON.stringify("round3-incorrect"));
    render(<Tab contestId={null} onSelectContest={vi.fn()} />);
    expect(visible("panel:round3")).toBe(true);
  });

  it("ignores a request to open the incorrect set", () => {
    const onSelect = vi.fn();
    useContestTabStore.setState({ requestedTab: "round3-incorrect" });
    render(<Tab contestId="round3" onSelectContest={onSelect} />);
    expect(screen.queryByText("panel:round3-incorrect")).toBeNull();
    expect(onSelect).not.toHaveBeenCalledWith("round3-incorrect");
    expect(useContestTabStore.getState().requestedTab).toBeNull();
  });

  it("still opens a contest another part of the app asks for", () => {
    const onSelect = vi.fn();
    useContestTabStore.setState({ requestedTab: "zcash" });
    render(<Tab contestId="round3" onSelectContest={onSelect} />);
    expect(onSelect).toHaveBeenCalledWith("zcash");
    expect(useContestTabStore.getState().requestedTab).toBeNull();
  });

  it("keeps a visited contest mounted, hidden, after moving on", () => {
    const { rerender } = render(<Tab contestId="round3" onSelectContest={vi.fn()} />);
    rerender(<Tab contestId="octant" onSelectContest={vi.fn()} />);
    expect(visible("panel:octant")).toBe(true);
    expect(screen.getByText("panel:round3")).toBeTruthy();
    expect(visible("panel:round3")).toBe(false);
  });
});
