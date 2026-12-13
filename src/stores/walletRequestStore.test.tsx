import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kit = vi.hoisted(() => ({ open: vi.fn(), status: "disconnected" }));
vi.mock("@reown/appkit/react", () => ({ useAppKit: () => ({ open: kit.open }) }));
vi.mock("wagmi", () => ({ useAccount: () => ({ status: kit.status }) }));
vi.mock("@/infofi/DeepIndexPage", () => ({ DeepIndexPage: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/App.tsx", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});

import { WalletConnect } from "@/components/WalletConnect";
import { useDropRequestOnceConnected, useWalletRequestStore } from "./walletRequestStore";

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const settle = () => pass(100);

beforeEach(() => {
  kit.open.mockReset();
  kit.status = "disconnected";
  useWalletRequestStore.setState({ requested: false, unavailable: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Connect wallet pressed before the wallet code is here", () => {
  it("is answered by a wallet that reconnects by itself: Disconnect does not open the modal later", async () => {
    vi.useFakeTimers();
    useWalletRequestStore.getState().request();
    // Connected on arrival, so WalletConnect, which would have used the press, was never drawn
    renderHook(() => useDropRequestOnceConnected(true));
    render(<WalletConnect />); // disconnected later
    await settle();
    expect(kit.open).not.toHaveBeenCalled();
  });

  it("opens the modal only once it is clear that no wallet comes back", async () => {
    vi.useFakeTimers();
    useWalletRequestStore.getState().request();
    renderHook(() => useDropRequestOnceConnected(false));
    const { rerender } = render(<WalletConnect />);
    await pass(20);
    kit.status = "reconnecting"; // starts just after the first render
    rerender(<WalletConnect />);
    await settle();
    expect(kit.open).not.toHaveBeenCalled();
    expect(screen.getByRole("button").textContent).toBe("Connecting");
    kit.status = "disconnected";
    rerender(<WalletConnect />);
    await settle();
    expect(kit.open).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button").textContent).toBe("Connect wallet");
  });

  it("does not stay on Connecting when the app cannot be loaded: it leads to Reload", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    Element.prototype.scrollIntoView = vi.fn();
    window.matchMedia ??= ((query: string) =>
      ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
    const { Root } = await import("../Root");
    useWalletRequestStore.getState().request();
    render(<Root />);
    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toMatch(/Trading could not be loaded/);
    const [connect] = screen.getAllByRole("button", { name: "Connect wallet" });
    expect(screen.queryByText("Connecting")).toBeNull();
    fireEvent.click(connect);
    expect(screen.queryByText("Connecting")).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("Reload the page"));
    vi.unstubAllGlobals();
  });
});
