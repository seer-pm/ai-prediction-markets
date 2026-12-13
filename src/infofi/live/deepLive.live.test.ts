/**
 * Runs the adapter against the live endpoints and prints what the Deep pages would get.
 * Off by default, so `npm test` stays offline:
 *
 *   DEEP_LIVE=1 npx vitest run src/infofi/live/deepLive.live.test.ts
 *
 * The on-chain payouts are final, so they are checked against the winner's fixture (read on
 * 2026-10-20): a wrong join between names and payoutNumerators fails here loudly.
 */
// @vitest-environment node
import { PSM3Abi } from "@/abis/PSM3Abi";
import { CHAIN_ID, collateral, PSM3_ADDRESSES, TOKENS_BY_CHAIN } from "@/utils/constants";
import { createPublicClient, formatUnits, http } from "viem";
import { optimism } from "viem/chains";
import { describe, expect, it } from "vitest";
import { applyFigures, buildDeepLive } from "./build";
import { contestChartMarkets } from "./chartMarkets";
import { loadChartFigures, loadDeepRaw, MARKETS_SEARCH_URL, type FetchFn, type SeerSearchFn } from "./sources";

const BASE = "https://deep.seer.pm/.netlify/functions/";

const fn: FetchFn = async (name, params) => {
  const res = await fetch(`${BASE}${name}${params ? `?${new URLSearchParams(params)}` : ""}`);
  if (!res.ok) throw new Error(`${name} ${res.status}`);
  return res.json();
};
const seer: SeerSearchFn = async (body) => {
  const res = await fetch(MARKETS_SEARCH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`markets-search ${res.status}`);
  return res.json();
};

/** useSusdsUsdRate, outside React: what the PSM3 pays in USDS for one sUSDS */
async function susdsUsd(): Promise<number | undefined> {
  try {
    const client = createPublicClient({ chain: optimism, transport: http() });
    const out = (await client.readContract({
      address: PSM3_ADDRESSES[CHAIN_ID],
      abi: PSM3Abi,
      functionName: "previewSwapExactIn",
      args: [collateral.address, TOKENS_BY_CHAIN[CHAIN_ID].USDS, 10n ** 18n],
    })) as bigint;
    return Number(formatUnits(out, 18));
  } catch {
    return undefined;
  }
}

const keyOf = (s: string) => s.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\/+$/, "").toLowerCase();
const r2 = (n: number | null | undefined) => (typeof n === "number" ? Math.round(n * 100) / 100 : n);

describe.skipIf(!process.env.DEEP_LIVE)("Deep live adapter", () => {
  it("builds every section from live data", { timeout: 600_000 }, async () => {
    const t0 = Date.now();
    const raw = await loadDeepRaw(fn, seer);
    const tRaw = Date.now() - t0;
    const ids = [...new Set(Object.values(contestChartMarkets(raw)).flatMap((s) => s.ids))];
    const [charts, rate] = await Promise.all([loadChartFigures(fn, ids), susdsUsd()]);
    const live = applyFigures(buildDeepLive(raw), raw, charts, rate);
    const { D, DT, juror } = live;
    const deep = D.deep;
    const log: string[] = [];
    const p = (...a: unknown[]) => log.push(a.map(String).join(" "));

    p(`readAt ${live.readAt}  core ${tRaw} ms  chart markets ${ids.length}  sUSDS→USD ${rate ?? "unread"}`);
    p(`slowest sources: ${Object.entries(raw.timings).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${v} ms`).join(", ")}`);
    p(`missing: ${deep.missing.length ? deep.missing.join(" | ") : "none"}`);
    p(`\ncontests ${deep.contests.length}`);
    for (const c of deep.contests)
      p(
        `  ${c.id.padEnd(17)} ${c.status.padEnd(9)} hidden=${c.hiddenFromSwitcher ? 1 : 0} outcomes=${c.outcomeCount} ` +
          `vol=${r2(c.volumeUsd)} liq=${r2(c.liquidityUsd)}${c.valuesApproximate ? " ~" : ""} wallets=${c.leaderboardWallets} csv=${c.csv ? c.csv.headers : "-"}`,
      );

    const mw = deep.marketWasWrong;
    p(`\nrows per contest`);
    p(`  round3 (DT.originality)     ${DT.originality.length}`);
    p(`  round2 (DT.originalityR2)   ${DT.originalityR2.length}`);
    p(`  round2-l2 (DT.dependencies) ${Object.keys(DT.dependencies).length} repos, ${Object.values(DT.dependencies).reduce((t, d) => t + d.deps.length, 0)} priced deps`);
    p(`  round2-l1 (juror outcomes)  ${juror?.outcomes.length}`);
    p(`  round1                      ${mw.round1?.rows.length}`);
    p(`  octant (featuredContest)    ${deep.featuredContest?.rows.length}`);
    p(`  zcash                       ${mw.zcashGrants?.rows.length}  wrong@50=${mw.zcashGrants?.calledWrongAt50pct} brier=${mw.zcashGrants?.brierScore?.toFixed(3)}`);
    p(`  zcash-q4                    ${mw.zcashGrantsByContest["zcash-q4"]?.rows.length}  resolved=${mw.zcashGrantsByContest["zcash-q4"]?.rows.filter((r) => r.result).length}`);
    p(`  zcash-nu7                   ${mw.zcashNu7.length} questions`);
    p(`  headline miss: ${JSON.stringify(mw.headline)}`);

    p(`\njuror ${juror?.id} "${juror?.title.slice(0, 60)}…" resolved=${juror?.resolved} vol=${r2(juror?.volumeUSD)} liq=${r2(juror?.liquidityUSD)}`);
    for (const o of (juror?.outcomes ?? []).slice().sort((a, b) => (b.payout ?? 0) - (a.payout ?? 0)).slice(0, 8))
      p(`  ${o.name.padEnd(40).slice(0, 40)} price ${r2(o.price)}%  jury ${r2((o.payout ?? NaN) * 100)}%${o.isWinner ? "" : " (no payout)"}`);
    const inv = juror?.outcomes.filter((o) => o.isInvalid) ?? [];
    p(`  … ${juror?.outcomes.length} outcomes, invalid: ${inv.map((o) => o.name).join(", ")}, payouts sum ${r2((juror?.outcomes ?? []).reduce((t, o) => t + (o.payout ?? 0), 0))}`);

    p(`\noctant rows (market / sample / resolved %), sums ${JSON.stringify(deep.featuredContest?.sums, (_k, v) => (typeof v === "number" ? r2(v) : v))}`);
    for (const r of (deep.featuredContest?.rows ?? []).slice().sort((a, b) => (b.resolvedPct ?? 0) - (a.resolvedPct ?? 0)).slice(0, 8))
      p(`  ${r.project.padEnd(28)} ${r2(r.marketPct)} / ${r2(r.samplePredictionPct)} / ${r2(r.resolvedPct)}  (${r.side})`);

    const lb = deep.leaderboard;
    p(`\nleaderboard global: ${lb?.rows.length} rows of ${lb?.wallets} wallets, updated ${lb?.updatedAt}`);
    for (const r of lb?.rows.slice(0, 5) ?? [])
      p(`  #${r.rank} ${(r.label ?? r.address).padEnd(44)} pnl ${r2(r.pnlUsd)}  vol ${r2(r.volumeUsd)}  roi ${r2(r.roiPct)}%  markets ${r.marketCount}  merged ${r.mergedWallets}`);
    p(`  per contest: ${Object.entries(lb?.perContest ?? {}).map(([k, v]) => `${k}=${v.wallets}`).join(", ")}`);
    p(`  labelled rows: ${lb?.rows.filter((r) => r.label).length}`);

    // Tree coverage: every repository the tree can open should have its dependency market
    const depKeys = new Set(Object.keys(DT.dependencies).map(keyOf));
    const l1Keys = (juror?.outcomes ?? []).filter((o) => !o.isInvalid && !/^other/i.test(o.name)).map((o) => keyOf(o.name));
    const r3Keys = DT.originality.map((r) => keyOf(r.repo));
    const cover = (keys: string[]) => `${keys.filter((k) => depKeys.has(k)).length}/${keys.length}`;
    const orphan = [...depKeys].filter((k) => !l1Keys.includes(k) && !r3Keys.includes(k));
    p(`\ntree: dependencies cover L1 repos ${cover(l1Keys)}, Round 3 repos ${cover(r3Keys)}; dependency repos in neither: ${orphan.length}${orphan.length ? ` (${orphan.slice(0, 6).join(", ")})` : ""}`);
    p(`  L1 repos with no dependency market: ${l1Keys.filter((k) => !depKeys.has(k)).slice(0, 12).join(", ")}`);
    const firstDep = Object.entries(DT.dependencies)[0];
    p(`  e.g. ${firstDep?.[0]}: ${firstDep?.[1].deps.slice(0, 3).map(([n, v]) => `${n} ${r2(v * 100)}%`).join(", ")}`);

    console.log(log.join("\n"));

    // Final on-chain results, checked against the winner's fixture
    const jury = (name: string) => (juror?.outcomes.find((o) => o.name === name)?.payout ?? NaN) * 100;
    expect(jury("ethereum/go-ethereum")).toBeCloseTo(4.566, 2);
    const pg = deep.featuredContest?.rows.find((r) => r.project === "Protocol Guild");
    expect(pg?.resolvedPct).toBeCloseTo(3.91, 1);
    const eips = mw.round1?.rows.find((r) => keyOf(r.repo) === "ethereum/eips");
    expect(eips?.resolvedPct).toBeCloseTo(29.03, 1);
    expect(mw.zcashGrants?.rows.find((r) => r.proposal === "Zcash Grants Hub")?.result).toBe("No");
    expect(mw.zcashGrants?.calledWrongAt50pct).toBe(10);
    expect(mw.zcashGrants?.brierScore).toBeCloseTo(0.157, 2);
    expect(mw.zcashNu7.find((q) => q.q === "Q1")?.winner).toBe("Preserve halvings");
    expect(deep.contests.find((c) => c.id === "zcash-q4")?.screenTitles?.[0]).toMatch(/Q4 2026/);
    expect(deep.contests.map((c) => c.id)).toEqual(
      expect.arrayContaining(["round3", "zcash-q4", "zcash-nu7", "zcash", "octant", "round2-l2", "round2-l1", "round2", "round1"]),
    );
  });
});
