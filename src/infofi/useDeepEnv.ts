import { useEffect, useState } from "react";
import type { DeepLive } from "./live";
import { useDeepData } from "./live";

/**
 * The data the winner's renderers read (SEER_DATA.deep, DEEP_TREE and the juror-weight market),
 * from live sources (src/infofi/live). In development, `?fixture=winner` swaps in the winner's own
 * snapshot from public/__fixture (local only, never committed), so a page can be diffed against
 * the winner's page with identical data.
 */
export function useDeepEnvData(): { data: DeepLive | null; error: Error | null } {
  const fixture = import.meta.env.DEV && new URLSearchParams(window.location.search).get("fixture") === "winner";
  const live = useDeepData({ enabled: !fixture });
  const [fx, setFx] = useState<DeepLive | null>(null);
  useEffect(() => {
    if (!fixture) return;
    let gone = false;
    void loadWinnerFixture().then((d) => {
      if (!gone) setFx(d);
    });
    return () => {
      gone = true;
    };
  }, [fixture]);
  if (fixture) return { data: fx, error: null };
  return { data: live.data ?? null, error: (live.error as Error | null) ?? null };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- the winner's snapshot, read as it is (dev only) */
async function loadWinnerFixture(): Promise<DeepLive> {
  const win: Record<string, unknown> = {};
  for (const f of ["data.js", "tree-data.js"]) {
    const text = await (await fetch(`/__fixture/${f}`)).text();
    new Function("window", text)(win);
  }
  const D = win.SEER_DATA as { deep: unknown; markets: { markets: Array<Record<string, any>> } };
  const m = D.markets.markets.find((x) => x.id.toLowerCase() === "0xc6c82f5ff9b57722f4831d1dbcae3809cf12c0b9")!;
  const nums = m.outcomes.map((o: any) => Number(o.payoutNumerator) || 0);
  const sum = nums.reduce((t: number, v: number) => t + v, 0);
  const juror = {
    id: m.id,
    chainId: String(m.chainId),
    title: m.title,
    resolved: !!m.resolved,
    outcomes: m.outcomes.map((o: any, i: number) => ({
      name: String(o.name).trim(),
      price: typeof o.pricePct === "number" ? o.pricePct : null,
      isInvalid: !!o.isInvalid,
      isWinner: o.isWinner === true,
      payout: sum > 0 ? nums[i] / sum : null,
    })),
    liquidityUSD: m.liquidityUSD,
    volumeUSD: m.volumeUSD,
    url: `https://app.seer.pm/markets/${m.chainId}/${m.id}`,
  };
  return { D: { deep: D.deep }, DT: win.DEEP_TREE, juror, readAt: "2026-10-20T12:00:00Z" } as unknown as DeepLive;
}
