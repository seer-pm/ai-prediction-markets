import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeaderboardPanel } from "./LeaderboardPanel";

const scopes: string[] = [];
vi.mock("@/hooks/useLeaderboard", () => ({
  useLeaderboard: (o: { scope: string }) => {
    scopes.push(o.scope);
    return { data: { rows: [], total: 0, updatedAt: null }, isLoading: false, error: null };
  },
  fetchLeaderboardRank: vi.fn(),
}));
vi.mock("@/hooks/useTradeWalletStatus", () => ({ useTradeWalletStatus: () => ({ account: undefined, tradeExecutor: undefined }) }));
vi.mock("@/hooks/useEnsNames", () => ({ useEnsNames: () => ({}) }));
vi.mock("@/hooks/useProfiles", () => ({ useProfiles: () => ({}) }));
vi.mock("@/hooks/usePredictionScores", () => ({ usePredictionScores: () => ({}) }));

const select = () => screen.getByRole("combobox") as HTMLSelectElement;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  scopes.length = 0;
});

describe("LeaderboardPanel ?contest=", () => {
  it("opens on the contest the link names", () => {
    window.history.replaceState(null, "", "/leaderboard?contest=round3");
    render(<LeaderboardPanel active />);
    expect(select().value).toBe("round3");
    expect(scopes.at(-1)).toBe("round3");
  });

  it("ignores a contest that has no board", () => {
    window.history.replaceState(null, "", "/leaderboard?contest=nope");
    render(<LeaderboardPanel active />);
    expect(select().value).toBe("global");
  });

  it("re-reads the query when the kept-alive view is shown again", () => {
    window.history.replaceState(null, "", "/leaderboard");
    const { rerender } = render(<LeaderboardPanel active />);
    expect(select().value).toBe("global");
    rerender(<LeaderboardPanel active={false} />);
    window.history.pushState(null, "", "/leaderboard?contest=octant");
    rerender(<LeaderboardPanel active />);
    expect(select().value).toBe("octant");
  });
});
