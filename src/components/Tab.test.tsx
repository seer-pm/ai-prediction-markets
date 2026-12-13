import { cleanup, render, screen } from "@testing-library/react";
import { Suspense, type ReactElement, type ReactNode } from "react";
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
// The page around the panel draws from live data; the routing between panels is under test here.
vi.mock("@/infofi/DeepContestPage", () => ({
  DeepContestPage: ({ Component, switcher }: { Component: () => ReactElement; switcher: ReactNode }) => (
    <>
      {switcher}
      <Suspense fallback={null}>
        <Component />
      </Suspense>
    </>
  ),
}));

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

// A panel is its own file, loaded when its contest is first opened.
const opened = async (text: string) => {
  await screen.findByText(text);
  return visible(text);
};

beforeEach(() => {
  window.localStorage.clear();
  useContestTabStore.setState({ requestedTab: null });
});
afterEach(cleanup);

describe("Tab (contest workspace)", () => {
  it("opens on the corrected Round 3 when the URL names no contest", async () => {
    const onSelect = vi.fn();
    render(<Tab navigate={vi.fn()} active contestId={null} onSelectContest={onSelect} />);
    expect(await opened("panel:round3")).toBe(true);
    expect((screen.getByRole("combobox", { name: "Switch contest" }) as HTMLSelectElement).value).toBe("round3");
    // ...and puts that contest in the URL without adding a history entry.
    expect(onSelect).toHaveBeenCalledWith("round3", { replace: true });
  });

  it("opens the contest the URL names", async () => {
    render(<Tab navigate={vi.fn()} active contestId="zcash" onSelectContest={vi.fn()} />);
    expect(await opened("panel:zcash")).toBe(true);
    const select = screen.getByRole("combobox", { name: "Switch contest" }) as HTMLSelectElement;
    expect(select.value).toBe("zcash");
    expect(select.selectedOptions[0].parentElement?.getAttribute("label")).toBe("Ended");
  });

  it("does not mention the incorrect set anywhere, switcher included", async () => {
    const { container } = render(<Tab navigate={vi.fn()} active contestId={null} onSelectContest={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Switch contest" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/incorrect|withdraw|relaunch/i);
    expect(container.textContent).not.toMatch(/incorrect/i);
    expect(screen.queryByText("panel:round3-incorrect")).toBeNull();
  });

  it("lists the live contests first in the switcher", async () => {
    render(<Tab navigate={vi.fn()} active contestId={null} onSelectContest={vi.fn()} />);
    const items = screen.getAllByRole("option").map((item) => item.textContent);
    expect(items.slice(0, 2)).toEqual(["Round 3 · Originality", "Zcash · Grants Round 2"]);
  });

  it("falls back to Round 3 for a link to the incorrect set", async () => {
    const onSelect = vi.fn();
    render(<Tab navigate={vi.fn()} active contestId="round3-incorrect" onSelectContest={onSelect} />);
    expect(await opened("panel:round3")).toBe(true);
    expect(screen.queryByText("panel:round3-incorrect")).toBeNull();
    expect(onSelect).toHaveBeenCalledWith("round3", { replace: true });
  });

  it("falls back to the last contest opened, but never to the incorrect set", async () => {
    window.localStorage.setItem("active-contest", JSON.stringify("octant"));
    const { unmount } = render(<Tab navigate={vi.fn()} active contestId={null} onSelectContest={vi.fn()} />);
    expect(await opened("panel:octant")).toBe(true);
    unmount();

    window.localStorage.setItem("active-contest", JSON.stringify("round3-incorrect"));
    render(<Tab navigate={vi.fn()} active contestId={null} onSelectContest={vi.fn()} />);
    expect(await opened("panel:round3")).toBe(true);
  });

  it("ignores a request to open the incorrect set", async () => {
    const onSelect = vi.fn();
    useContestTabStore.setState({ requestedTab: "round3-incorrect" });
    render(<Tab navigate={vi.fn()} active contestId="round3" onSelectContest={onSelect} />);
    expect(screen.queryByText("panel:round3-incorrect")).toBeNull();
    expect(onSelect).not.toHaveBeenCalledWith("round3-incorrect");
    expect(useContestTabStore.getState().requestedTab).toBeNull();
  });

  it("still opens a contest another part of the app asks for", async () => {
    const onSelect = vi.fn();
    useContestTabStore.setState({ requestedTab: "zcash" });
    render(<Tab navigate={vi.fn()} active contestId="round3" onSelectContest={onSelect} />);
    expect(onSelect).toHaveBeenCalledWith("zcash");
    expect(useContestTabStore.getState().requestedTab).toBeNull();
  });

  it("keeps a visited contest mounted, hidden, after moving on", async () => {
    const { rerender } = render(<Tab navigate={vi.fn()} active contestId="round3" onSelectContest={vi.fn()} />);
    rerender(<Tab navigate={vi.fn()} active contestId="octant" onSelectContest={vi.fn()} />);
    expect(await opened("panel:octant")).toBe(true);
    expect(screen.getByText("panel:round3")).toBeTruthy();
    expect(visible("panel:round3")).toBe(false);
  });
});
