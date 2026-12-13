import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kit = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@reown/appkit/react", () => ({ useAppKit: () => ({ open: kit.open }) }));
vi.mock("wagmi", () => ({ useAccount: () => ({ isConnecting: false }) }));
vi.mock("@/infofi/DeepIndexPage", () => ({ DeepIndexPage: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/App.tsx", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});

import { WalletConnect } from "@/components/WalletConnect";
import { useDropRequestOnceConnected, useWalletRequestStore } from "./walletRequestStore";

beforeEach(() => {
  kit.open.mockReset();
  useWalletRequestStore.setState({ requested: false, unavailable: false });
});
afterEach(cleanup);

describe("Connect wallet pressed before the wallet code is here", () => {
  it("is answered by a wallet that reconnects by itself: Disconnect does not open the modal later", () => {
    useWalletRequestStore.getState().request();
    // Connected on arrival, so WalletConnect, which would have used the press, was never drawn
    renderHook(() => useDropRequestOnceConnected(true));
    render(<WalletConnect />); // disconnected later
    expect(kit.open).not.toHaveBeenCalled();
  });

  it("still opens the modal when no wallet came back", () => {
    useWalletRequestStore.getState().request();
    renderHook(() => useDropRequestOnceConnected(false));
    render(<WalletConnect />);
    expect(kit.open).toHaveBeenCalledTimes(1);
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
