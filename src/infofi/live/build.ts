/**
 * Live reads -> the winner's Deep data shapes. Pure: no fetching, no clock, no React.
 *
 * Each field says where it comes from:
 *   [fn:<name>]   a deep netlify function (deep.seer.pm/.netlify/functions/<name>), the same one the
 *                 contest tabs read. Prices are Uniswap pool prices; payoutNumerators are read
 *                 on-chain (OP Mainnet) by the function.
 *   [seer]        Seer's markets-search (app.seer.pm), title only.
 *   [app:<file>]  the app's own definitions and copy (src/...).
 *   [derived]     computed here from the fields above.
 */
import { CONTEST_COPY } from "@/utils/contestCopy";
import { DEEP_CONTESTS, LEADERBOARD_CONTESTS, type Contest } from "@/utils/contests";
import { ORIGINALITY_CSV_FORMAT, csvFormatOf } from "@/utils/csvFormats";
import { collateral, L1_MARKET_ID, OCTANT_MARKET_ID, getSeerMarketUrl } from "@/utils/constants";
import { l2MarketOutcomes } from "@/utils/l2MarketOutcomes";
import { ORIGINALITY_ROUND_3, ORIGINALITY_ROUND_3_INCORRECT } from "@/utils/originalityRounds";
import { sampleOctantPredictions } from "@/utils/sampleOctantPredictions";
import { TX_PHASE_LABELS } from "@/utils/txPhases";
import { NO_INDEX, YES_INDEX } from "@/utils/zcashMarkets";
import { ZCASH_NU7_MARKET_IDS } from "@/utils/zcashNu7Markets";
import { ZCASH_ROUNDS } from "@/utils/zcashRounds";
import type { BoardResponse, ChartFigure, DeepRaw, OriginalityResponse, ZcashResponse } from "./sources";
import type {
  ContestBoard,
  CsvFormat,
  DeepContest,
  DeepData,
  DeepLive,
  DeepTree,
  FeaturedContest,
  GrantsSummary,
  JurorModel,
  LeaderboardRow,
  MarketWasWrong,
  Nu7Question,
  OriginalitySample,
  OriginalityTreeRow,
  Settlement,
} from "./types";

const FN = "https://deep.seer.pm/.netlify/functions/";

/* ---------- small helpers ---------- */

const isInvalid = (name: string) => /^invalid/i.test(name.trim()); // "Invalid" and "Invalid result"
const isOther = (name: string) => /^other repositories/i.test(name.trim());
const pct = (p: number | null | undefined) => (typeof p === "number" && Number.isFinite(p) ? p * 100 : null);
const lc = (s: string) => s.toLowerCase();

/** payoutNumerators -> shares of 1; null when nothing is reported (all zero / missing) */
function shares(nums: readonly string[] | undefined): number[] | null {
  if (!nums?.length) return null;
  const v = nums.map((n) => {
    try {
      return Number(BigInt(n));
    } catch {
      return 0;
    }
  });
  const sum = v.reduce((a, b) => a + b, 0);
  return sum > 0 ? v.map((x) => x / sum) : null;
}

/** Index of each wrapped token, lowercased, so names join to payouts by token, never by key order */
const tokenIndex = (tokens: readonly string[]) => new Map(tokens.map((t, i) => [lc(t), i]));

/* ---------- CSV formats ---------- */

// [app:components/tabs/{L1Markets,L2Markets,OctantMarkets,ZcashNu7Markets}.tsx] Copied verbatim:
// these four are module-local consts there. Hoist them to utils/csvFormats.ts to drop the copies.
const L1_CSV_FORMAT: CsvFormat = {
  headers: "repo,parent,weight",
  exampleRows: [
    "https://github.com/a16z/helios,ethereum,0.01363775945",
    "https://github.com/ethereum/go-ethereum,ethereum,0.02100000",
  ],
  description: "One row per repository: its URL, its parent ecosystem, and the weight you predict.",
  valueColumn: "weight",
};
const L2_CSV_FORMAT: CsvFormat = {
  headers: "dependency,repo,weight",
  exampleRows: [
    "https://github.com/rust-lang/cc-rs,https://github.com/supranational/blst,0.01363775945",
    "https://github.com/eth-clients/holesky,https://github.com/status-im/nimbus-eth2,0.02100000",
  ],
  description:
    "One row per dependency: the dependency, the repository that depends on it, and the weight you predict.",
  valueColumn: "weight",
};
const OCTANT_CSV_FORMAT: CsvFormat = {
  headers: "project,percent",
  exampleRows: ["Protocol Guild,13.27", "Solidity,12.58"],
  description: "One row per project: its name, and the share of the round you predict (0–100).",
  valueColumn: "percent",
};
const ZCASH_NU7_CSV_FORMAT: CsvFormat = {
  headers: "question,outcome,prediction",
  exampleRows: ["1,2,0.45", "3,1,0.7"],
  description: "One row per outcome: the question number, the outcome number, and your prediction.",
  valueColumn: "prediction",
};

function csvOf(id: string): CsvFormat | null {
  switch (id) {
    case "round3":
    case "round3-incorrect":
    case "round2":
      return { ...ORIGINALITY_CSV_FORMAT, exampleRows: [...ORIGINALITY_CSV_FORMAT.exampleRows] }; // [app:utils/csvFormats.ts]
    case "zcash":
    case "zcash-q4": {
      const f = csvFormatOf(id); // [app:utils/csvFormats.ts]
      return { ...f, exampleRows: [...f.exampleRows] };
    }
    case "zcash-nu7":
      return ZCASH_NU7_CSV_FORMAT;
    case "octant":
      return OCTANT_CSV_FORMAT;
    case "round2-l2":
      return L2_CSV_FORMAT;
    case "round2-l1":
      return L1_CSV_FORMAT;
    default:
      return null; // round1 is settled and takes no file
  }
}

/* ---------- pool figures (volume / liquidity) ---------- */

/**
 * Which markets each contest's volume and liquidity figure sums, and what one unit of their
 * collateral is worth in sUSDS: the same ids and unit prices the contest tabs pass to FigureLabel.
 * Round 1 has no chart in the app, and the incorrect set is withdraw-only: neither gets a figure.
 */
export function contestChartMarkets(raw: DeepRaw): Record<string, { ids: string[]; unitPrice: number }> {
  const ids = (r?: { marketsData: Record<string, { id: string }> }) =>
    r ? Object.values(r.marketsData).map((m) => lc(m.id)) : [];
  const out: Record<string, { ids: string[]; unitPrice: number }> = {};
  // [app:components/tabs/OriginalityMarkets.tsx] child markets, collateral = parent outcome token
  if (raw.round3) out.round3 = { ids: ids(raw.round3), unitPrice: ORIGINALITY_ROUND_3.collateralUnitPrice ?? NaN };
  if (raw.round2 && raw.round2.parentWrappedTokens.length > 1)
    out.round2 = { ids: ids(raw.round2), unitPrice: 1 / (raw.round2.parentWrappedTokens.length - 1) };
  // [app:components/tabs/L2Charts.tsx] the tab shows one repository at a time; the contest figure is their sum
  if (raw.l2) out["round2-l2"] = { ids: ids(raw.l2), unitPrice: 1 / (l2MarketOutcomes.length - 1) };
  // [app:components/tabs/L1Markets.tsx, OctantMarkets.tsx] one market each, sUSDS collateral
  out["round2-l1"] = { ids: [lc(L1_MARKET_ID)], unitPrice: 1 };
  out.octant = { ids: [lc(OCTANT_MARKET_ID)], unitPrice: 1 };
  // [app:components/tabs/ZcashMarkets.tsx, ZcashNu7Charts.tsx]
  if (raw.zcash) out.zcash = { ids: ids(raw.zcash), unitPrice: 1 };
  if (raw.zcashQ4) out["zcash-q4"] = { ids: ids(raw.zcashQ4), unitPrice: 1 };
  out["zcash-nu7"] = { ids: ZCASH_NU7_MARKET_IDS.map(lc), unitPrice: 1 };
  return out;
}

/** "<amount> <collateral>" -> amount; undefined when not recorded (useMarketCharts' parseFigure) */
function cash(field: string | undefined): number | undefined {
  const [amount] = (field ?? "").split(" ");
  if (!amount) return undefined;
  const n = Number(amount);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Fill each contest's volumeUsd / liquidityUsd (and the juror's) from the chart figures.
 * USD = Σ collateral × unitPrice × sUSDS→USD rate, as FigureLabel prints it. With no rate there is
 * no dollar figure: null, never a 1:1 guess. A sum over a partly recorded set is withheld too.
 */
export function applyFigures(
  live: DeepLive,
  raw: DeepRaw,
  charts: Record<string, ChartFigure> | undefined,
  susdsUsd: number | undefined,
  /** Whether a missing `charts` / `susdsUsd` is still loading (else its read failed) */
  pending = false,
): DeepLive {
  const sets = contestChartMarkets(raw);
  if (!charts || !(typeof susdsUsd === "number" && susdsUsd > 0)) {
    const note = pending ? "reading" : "unread";
    const contests = live.D.deep.contests.map((c) => (sets[c.id] && Number.isFinite(sets[c.id].unitPrice) ? { ...c, figureNote: note } : c));
    return { ...live, D: { deep: { ...live.D.deep, contests } } } as DeepLive;
  }
  const sum = (ids: string[], field: keyof ChartFigure) => {
    const v = ids.map((id) => cash(charts[id]?.[field]));
    return v.length && v.every((x) => x !== undefined) ? v.reduce<number>((a, b) => a + (b as number), 0) : null;
  };
  const figure = (id: string) => {
    const s = sets[id];
    if (!s || !Number.isFinite(s.unitPrice)) return { volumeUsd: null, liquidityUsd: null };
    const vol = sum(s.ids, "totalVolumeMarket");
    const liq = sum(s.ids, "totalLiquidityMarket");
    return {
      volumeUsd: vol === null ? null : vol * s.unitPrice * susdsUsd,
      liquidityUsd: liq === null ? null : liq * s.unitPrice * susdsUsd,
    };
  };
  const contests = live.D.deep.contests.map((c) => {
    const f = figure(c.id);
    // A set with a figure whose sum came back partial: a failed read, not a missing figure
    const unread = sets[c.id] && Number.isFinite(sets[c.id].unitPrice) && (f.volumeUsd === null || f.liquidityUsd === null);
    return unread ? { ...c, ...f, figureNote: "unread" as const } : { ...c, ...f };
  });
  const l1 = figure("round2-l1");
  return {
    ...live,
    D: { deep: { ...live.D.deep, contests } },
    juror: live.juror && { ...live.juror, volumeUSD: l1.volumeUsd, liquidityUSD: l1.liquidityUsd },
  };
}

/* ---------- sections ---------- */

function originalityRows(r: OriginalityResponse | undefined): OriginalityTreeRow[] {
  if (!r) return [];
  return Object.entries(r.marketsData)
    .filter(([, m]) => typeof m.upPrice === "number" && typeof m.downPrice === "number")
    .map(([repo, m]) => ({ repo, up: m.upPrice as number, down: m.downPrice as number, market: m.id }));
}

function dependencies(raw: DeepRaw): DeepTree["dependencies"] {
  const out: DeepTree["dependencies"] = {};
  if (!raw.l2) return out;
  const byId = new Map(raw.l2.markets.map((m) => [lc(m.id), m]));
  for (const [repo, m] of Object.entries(raw.l2.marketsData)) {
    const market = byId.get(lc(m.id));
    if (!market) continue;
    // [fn:get-l2-markets-data] prices[i] is outcomes[i]'s pool; the last outcome (Invalid) has none
    const deps = market.outcomes
      .map((name, i) => [name, m.prices[i]] as [string, number | null | undefined])
      .filter((d): d is [string, number] => !isInvalid(d[0]) && typeof d[1] === "number")
      .sort((a, b) => b[1] - a[1]);
    out[repo] = { market: m.id, deps };
  }
  return out;
}

function juror(raw: DeepRaw): JurorModel | null {
  const l1 = raw.l1;
  if (!l1) return null;
  const parent = l1.parentMarket;
  // [fn:get-l1-markets-data] outcome names are the marketsData keys; join them to the parent's
  // wrapped tokens (and so to payoutNumerators) by token address
  const nameOf = new Map(
    Object.entries(l1.marketsData)
      .filter(([, m]) => lc(m.marketId) === lc(parent.id))
      .map(([name, m]) => [lc(m.id), { name, price: m.price }]),
  );
  const sh = shares(parent.payoutNumerators); // on-chain payoutNumerators, read by the function
  const outcomes = parent.wrappedTokens.map((t, i) => {
    const o = nameOf.get(lc(t));
    const name = o?.name ?? `Outcome ${i + 1}`;
    return {
      name,
      price: pct(o?.price), // pool price × 100
      isInvalid: isInvalid(name),
      isWinner: !!sh && sh[i] > 0,
      payout: sh ? sh[i] : null,
    };
  });
  return {
    source: "deep",
    id: lc(L1_MARKET_ID), // the market the app trades; markets-search lists a twin (0xc6c8…) on the same condition
    chainId: "10",
    chain: "OP Mainnet",
    // [seer] marketName; falls back to the contest label when markets-search is down
    title:
      raw.l1Search?.markets.find((m) => lc(m.id) === lc(L1_MARKET_ID))?.marketName ??
      DEEP_CONTESTS.find((c) => c.id === "round2-l1")!.label,
    type: "categorical",
    status: parent.marketStatus,
    resolved: !!sh,
    outcomes,
    liquidityUSD: null, // filled by applyFigures
    volumeUSD: null,
    collateral: collateral.symbol,
    url: getSeerMarketUrl(L1_MARKET_ID),
  };
}

function grants(contestId: "zcash" | "zcash-q4", r: ZcashResponse | undefined): GrantsSummary | null {
  if (!r) return null;
  const byId = new Map(r.markets.map((m) => [lc(m.id), m]));
  const rows = Object.entries(r.marketsData).map(([proposal, m]) => {
    const market = byId.get(lc(m.id));
    const sh = market?.payoutReported ? shares(market.payoutNumerators) : null;
    // [fn:get-zcash-markets-data] payoutNumerators at YES_INDEX / NO_INDEX (utils/zcashMarkets)
    const result: "Yes" | "No" | null = sh ? (sh[YES_INDEX] > sh[NO_INDEX] ? "Yes" : "No") : null;
    const yesPct = pct(m.yesPrice);
    const noPct = pct(m.noPrice);
    return {
      proposal,
      yesPct,
      noPct,
      yesPlusNoPct: yesPct !== null && noPct !== null ? yesPct + noPct : null,
      result,
      marketCalledIt: result && yesPct !== null ? yesPct >= 50 === (result === "Yes") : null,
    };
  });
  rows.sort((a, b) => (b.yesPct ?? -1) - (a.yesPct ?? -1));
  const scored = rows.filter((x) => x.result && x.yesPct !== null);
  return {
    contestId,
    proposals: rows.length,
    calledWrongAt50pct: scored.length ? scored.filter((x) => !x.marketCalledIt).length : null,
    brierScore: scored.length
      ? scored.reduce((t, x) => t + (x.yesPct! / 100 - (x.result === "Yes" ? 1 : 0)) ** 2, 0) / scored.length
      : null,
    note: "brier = mean((yes price − outcome)²) over the resolved proposals' last prices",
    rows,
  };
}

function nu7(raw: DeepRaw): Nu7Question[] {
  if (!raw.nu7) return [];
  return raw.nu7.markets.map((m) => {
    const sh = m.payoutReported ? shares(m.payoutNumerators) : null;
    const outs = m.outcomes
      .map((outcome, i) => ({ outcome, pricePct: pct(m.prices[i]), won: sh ? sh[i] > 0 : null }))
      .filter((o) => !isInvalid(o.outcome));
    const priced = outs.filter((o) => o.pricePct !== null);
    const fav = priced.length ? priced.reduce((a, b) => ((b.pricePct as number) > (a.pricePct as number) ? b : a)) : null;
    const winners = outs.filter((o) => o.won);
    const winner = winners.length === 1 ? winners[0].outcome : null;
    return {
      q: m.shortName, // [app:utils/zcashNu7Markets.ts] via the function
      topic: m.topic,
      question: m.marketName,
      outcomes: outs,
      favourite: fav?.outcome ?? null,
      winner,
      favouriteWon: fav && sh ? !!fav.won : null,
    };
  });
}

function featured(raw: DeepRaw): FeaturedContest | null {
  const r = raw.octant;
  if (!r) return null;
  const idx = tokenIndex(r.wrappedTokens);
  const sh = shares(r.payoutNumerators); // [fn:get-octant-markets-data] on-chain payoutNumerators
  const sample = new Map(sampleOctantPredictions.map((s) => [s.project, s.percent])); // [app:utils/sampleOctantPredictions.ts]
  const rows = Object.entries(r.marketsData)
    .filter(([project]) => !isInvalid(project))
    .map(([project, m]) => {
      const i = idx.get(lc(m.id));
      const marketPct = pct(m.price);
      const resolvedPct = sh && i !== undefined ? sh[i] * 100 : null;
      const samplePredictionPct = sample.get(project) ?? null;
      const gap = samplePredictionPct !== null && marketPct !== null ? samplePredictionPct - marketPct : null;
      return {
        project,
        marketPct,
        samplePredictionPct,
        predictionMinusMarketPp: gap,
        side: gap === null ? null : gap > 0 ? ("Above market" as const) : gap < 0 ? ("Below market" as const) : ("At market" as const),
        resolvedPct,
        resolvedMinusMarketPp: resolvedPct !== null && marketPct !== null ? resolvedPct - marketPct : null,
      };
    });
  const total = (k: "marketPct" | "samplePredictionPct" | "resolvedPct") =>
    rows.reduce((t, x) => t + (x[k] ?? 0), 0);
  return {
    contestId: "octant",
    question: CONTEST_COPY.octant.question, // [app:utils/contestCopy.ts]
    columns: {
      marketPct: "last pool price × 100",
      samplePredictionPct: "the app's own 'Sample CSV' for this contest, not a trader's submission",
      resolvedPct: "payoutNumerators normalised, the jury's final share",
    },
    sums: { marketPct: total("marketPct"), samplePredictionPct: total("samplePredictionPct"), resolvedPct: sh ? total("resolvedPct") : null },
    rows,
  };
}

function round1(raw: DeepRaw): MarketWasWrong["round1"] {
  const r = raw.round1;
  if (!r) return null;
  const idx = tokenIndex(r.wrappedTokens);
  const sh = shares(r.payoutNumerators); // [fn:get-markets-data] on-chain payoutNumerators
  const rows = Object.entries(r.marketsData)
    .filter(([repo]) => !isInvalid(repo))
    .map(([repo, m]) => {
      const i = idx.get(lc(m.id));
      return { repo, marketPct: pct(m.price), resolvedPct: sh && i !== undefined ? sh[i] * 100 : null };
    })
    .sort((a, b) => (b.resolvedPct ?? -1) - (a.resolvedPct ?? -1));
  return {
    note: "last pool price (contest resolved, pools idle) vs jury-resolved weight, every repository",
    headline: rows[0] ?? null,
    rows,
  };
}

function lbRow(r: BoardResponse["rows"][number], profiles: DeepRaw["profiles"]): LeaderboardRow {
  return {
    rank: r.rank,
    label: profiles[lc(r.address)]?.displayName || null, // [fn:get-profiles]
    address: r.address,
    pnlUsd: r.pnl,
    volumeUsd: r.volume,
    roiPct: typeof r.roi === "number" ? r.roi * 100 : null, // the API's roi is a fraction
    marketCount: r.marketCount,
    mergedWallets: r.mergedWallets?.length ?? 0,
    score: null, // only on sortBy=score
  };
}

function originalitySample(raw: DeepRaw): OriginalitySample | null {
  const rows = originalityRows(raw.round3).map((r) => ({ repo: r.repo, up: r.up, down: r.down, upPlusDown: r.up + r.down }));
  if (!rows.length) return null;
  const sums = rows.map((r) => r.upPlusDown);
  return {
    contestId: "round3",
    // [app:components/trade/OriginalityTradingInterface.tsx]
    copyOnPage: "Each repository trades as a scalar pair, so UP and DOWN always sum to one.",
    upPlusDownRange: [Math.min(...sums), Math.max(...sums)],
    upPlusDownMean: sums.reduce((a, b) => a + b, 0) / sums.length,
    top10ByUp: [...rows].sort((a, b) => b.up - a.up).slice(0, 10),
  };
}

/* ---------- contests ---------- */

function contests(raw: DeepRaw, boards: Record<string, ContestBoard>): DeepContest[] {
  const count = (id: string): number | null => {
    switch (id) {
      case "round3":
        return raw.round3 ? Object.keys(raw.round3.marketsData).length : null;
      case "round3-incorrect":
        return (DEEP_CONTESTS.find((c) => c.id === id) as Contest).marketIds?.length ?? null; // [app:utils/contests.ts]
      case "round2":
        return raw.round2 ? Object.keys(raw.round2.marketsData).length : null;
      case "round2-l2":
        return raw.l2 ? Object.keys(raw.l2.marketsData).length : null;
      case "round2-l1": // named repositories in the parent and in its "Other repositories" child
        return raw.l1 ? Object.keys(raw.l1.marketsData).filter((n) => !isInvalid(n) && !isOther(n)).length : null;
      case "octant":
        return raw.octant ? Object.keys(raw.octant.marketsData).filter((n) => !isInvalid(n)).length : null;
      case "round1":
        return raw.round1 ? Object.keys(raw.round1.marketsData).filter((n) => !isInvalid(n)).length : null;
      case "zcash":
        return raw.zcash ? Object.keys(raw.zcash.marketsData).length : null;
      case "zcash-q4":
        return raw.zcashQ4 ? Object.keys(raw.zcashQ4.marketsData).length : null;
      case "zcash-nu7":
        return raw.nu7 ? raw.nu7.markets.reduce((t, m) => t + m.outcomes.filter((o) => !isInvalid(o)).length, 0) : null;
      default:
        return null;
    }
  };
  const approx = new Set(["round3", "round2", "round2-l2"]); // unitPrice ≠ 1: the tabs print "~"
  const eyebrow: Record<string, string> = {
    zcash: `Zcash · ${ZCASH_ROUNDS.zcash.poll}`, // [app:utils/zcashRounds.ts]
    "zcash-q4": `Zcash · ${ZCASH_ROUNDS["zcash-q4"].poll}`,
  };
  return (DEEP_CONTESTS as readonly Contest[])
    .filter((c) => !c.hidden || c.incorrect)
    .map((c) => {
      // [app:utils/contests.ts] id, label, finished, incorrect; [app:utils/contestCopy.ts] copy
      const copy = CONTEST_COPY[c.id];
      const isIncorrect = !!c.incorrect;
      return {
        id: c.id,
        label: c.label,
        ...(eyebrow[c.id] ? { eyebrow: eyebrow[c.id] } : {}),
        status: isIncorrect ? "incorrect" : c.finished ? "ended" : "live",
        hiddenFromSwitcher: isIncorrect || !!c.hidden,
        ...(isIncorrect
          ? {
              replacedBy: ORIGINALITY_ROUND_3_INCORRECT.incorrect?.replacedBy, // [app:utils/originalityRounds.ts]
              // [app:components/Round3Withdraw.tsx]
              notice: "These Round 3 markets were created with a level missing and have been replaced. Trading here is closed.",
            }
          : {}),
        // deep.js question(c) falls back to the last screen title: the app's question line goes there
        screenTitles: copy?.question ? [copy.question] : null,
        mechanism: copy?.predicts ?? (isIncorrect ? CONTEST_COPY.round3.predicts : ""),
        question: copy?.question ?? null,
        outcomeCount: count(c.id),
        outcomeUnit: copy?.outcomes ?? "repositories",
        volumeUsd: null, // [derived] applyFigures, from [fn:get-market-charts]
        liquidityUsd: null,
        valuesApproximate: approx.has(c.id),
        csv: csvOf(c.id),
        leaderboardWallets: boards[c.id]?.wallets ?? null, // [fn:get-leaderboard?scope=<id>] total
      } satisfies DeepContest;
    });
}

/* ---------- settlement ---------- */

/**
 * How far each contest's result is in, read from the field its contest panel gates Redeem on:
 * a market's marketStatus "closed" (MarketStatus.CLOSED in @seer-pm/sdk); Round 1, whose response
 * carries no status, by its reported payout. Round 2 counts its parent with the children, as its
 * panel redeems both. A contest whose source did not load is left out.
 */
export function settlement(raw: DeepRaw): Record<string, Settlement> {
  const closed = (status?: string) => status === "closed";
  const of = (statuses: (string | undefined)[]): Settlement | undefined => {
    if (!statuses.length) return undefined;
    const n = statuses.filter(closed).length;
    return n === 0 ? "none" : n === statuses.length ? "all" : "some";
  };
  const paid = (numerators?: string[]): Settlement | undefined =>
    numerators ? (numerators.some((x) => x !== "0") ? "all" : "none") : undefined;
  const originality = (r?: OriginalityResponse) =>
    r ? of([r.parentMarketStatus, ...r.markets.map((m) => m.marketStatus)]) : undefined;
  const out: Record<string, Settlement | undefined> = {
    round1: raw.round1 ? (raw.round1.marketStatus ? of([raw.round1.marketStatus]) : paid(raw.round1.payoutNumerators)) : undefined,
    octant: raw.octant ? (raw.octant.marketStatus ? of([raw.octant.marketStatus]) : paid(raw.octant.payoutNumerators)) : undefined,
    "round2-l1": raw.l1 ? of([raw.l1.parentMarket.marketStatus, raw.l1.otherMarket.marketStatus]) : undefined,
    "round2-l2": raw.l2 ? of(raw.l2.markets.map((m) => m.marketStatus)) : undefined,
    round2: originality(raw.round2),
    round3: originality(raw.round3),
    zcash: raw.zcash ? of(raw.zcash.markets.map((m) => m.marketStatus)) : undefined,
    "zcash-q4": raw.zcashQ4 ? of(raw.zcashQ4.markets.map((m) => m.marketStatus)) : undefined,
    "zcash-nu7": raw.nu7 ? of(raw.nu7.markets.map((m) => m.marketStatus)) : undefined,
  };
  return Object.fromEntries(Object.entries(out).filter((e): e is [string, Settlement] => !!e[1]));
}

/* ---------- entry point ---------- */

export function buildDeepLive(raw: DeepRaw): DeepLive {
  const perContest: Record<string, ContestBoard> = {};
  for (const c of LEADERBOARD_CONTESTS) {
    const b = raw.boards[c.id];
    if (!b) continue;
    const rows = b.rows.map((r) => lbRow(r, raw.profiles));
    perContest[c.id] = { wallets: b.total, updatedAt: b.updatedAt, top3: rows.slice(0, 3), rows };
  }

  const zcashQ3 = grants("zcash", raw.zcash);
  const zcashQ4 = grants("zcash-q4", raw.zcashQ4);
  const worstMiss = zcashQ3?.rows
    .filter((r) => r.marketCalledIt === false && r.yesPct !== null)
    .sort((a, b) => Math.abs((b.yesPct as number) - (b.result === "Yes" ? 100 : 0)) - Math.abs((a.yesPct as number) - (a.result === "Yes" ? 100 : 0)))[0];
  const j = juror(raw);

  const deep: DeepData = {
    snapshotDate: raw.readAt.slice(0, 10),
    sources: [
      `${FN}get-{markets,l1-markets,l2-markets,octant-markets,zcash-markets,zcash-nu7-markets,originality-markets,originality-r3-v3-markets}-data`,
      `${FN}get-leaderboard?scope=<global|contest>&period=all&sortBy=pnl`,
      `${FN}get-profiles`,
      `${FN}get-market-charts`,
      "POST https://app.seer.pm/.netlify/functions/markets-search (juror market title)",
    ],
    app: {
      name: "Deep",
      url: "https://deep.seer.pm",
      chain: "Optimism",
      collateral: collateral.symbol, // [app:utils/constants.ts]
    },
    contests: contests(raw, perContest),
    featuredContest: featured(raw),
    marketWasWrong: {
      headline:
        worstMiss && worstMiss.result
          ? { contestId: "zcash", proposal: worstMiss.proposal, yesPct: worstMiss.yesPct as number, result: worstMiss.result }
          : null,
      zcashGrants: zcashQ3,
      zcashGrantsByContest: Object.fromEntries(
        [zcashQ3, zcashQ4].filter((g): g is GrantsSummary => !!g).map((g) => [g.contestId, g]),
      ),
      round1: round1(raw),
      zcashNu7: nu7(raw),
    },
    liveContestSample: originalitySample(raw),
    round2L1TopWeights: (j?.outcomes ?? [])
      .filter((o) => !o.isInvalid && !isOther(o.name) && o.price !== null)
      .sort((a, b) => (b.price as number) - (a.price as number))
      .slice(0, 10)
      .map((o) => ({ repo: o.name, marketPct: o.price as number })),
    leaderboard: raw.board
      ? {
          scope: "global",
          period: "all",
          sortBy: "pnl",
          unit: "USD",
          updatedAt: raw.board.updatedAt,
          wallets: raw.board.total,
          periods: ["1d", "1w", "1m", "all"], // [netlify/functions/utils/seerLeaderboard.ts] LEADERBOARD_PERIODS
          sortOptions: ["pnl", "volume", "roi", "score"], // LEADERBOARD_SORTS
          // [app:components/leaderboard/LeaderboardPanel.tsx]
          copy: "Every wallet across all deep markets, ranked by profit/loss. Profit is realised and marked-to-market, in USD.",
          scoreNote: "Scores come with sortBy=score only; this board is ranked by profit/loss",
          rows: raw.board.rows.map((r) => lbRow(r, raw.profiles)),
          perContest,
        }
      : null,
    strategy: {
      // [app:utils/txPhases.ts] TX_PHASE_LABELS
      steps: (["mint", "sell", "buy", "merge", "redeem", "unwind"] as const).map((p) => TX_PHASE_LABELS[p]),
      // Each sentence is the app's own "How it works" copy, word for word:
      // mint/sell/merge/buy [app:components/trade/TradingInterface.tsx] (the L1 strategy),
      // yesNoArb [app:components/trade/ZcashTradingInterface.tsx]
      stepCopy: {
        mint: "Mint complete sets from your sUSDS input.",
        sell: "Sell repositories priced above your weight, down to your weight or your balance.",
        merge: "Merge leftover complete sets back to sUSDS.",
        buy: "Split the proceeds across repositories priced below your weight, in proportion to the gap, and buy each up to your weight.",
        yesNoArb: "Where yes and no together cost more than 1.02, mint complete sets and sell both sides until they sum to 1 — this ignores your prediction.",
      },
      // The labels a run shows, in order: [app:utils/txPhases.ts] authorize; hooks/useExecute*Strategy.ts
      // requote label and useExecuteZcashNu7Strategy.ts batch message; components/trade/StrategyDialog.tsx
      runStates: [
        TX_PHASE_LABELS.authorize,
        "Re-reading balances and refreshing quotes",
        "Minting sets and trading to your predictions",
        "Strategy executed",
        "The run stopped",
      ],
      // [app:utils/errors.ts] PATTERNS headlines (module-local) and StrategyDialog.tsx
      errors: [
        "The batch was too large to fit in one transaction.",
        "Prices moved while the trade was being submitted.",
        "Quotes could not be fetched",
      ],
      // [app:components/trade/UnclaimedPayouts.tsx], tabs/L1Markets.tsx
      redeem: { title: "Unclaimed payouts", body: "Settled contests you still hold winning positions in.", action: "Redeem to sUSDS" },
      // tradeWallet: left out. The winner's sentence is not in the app.
    },
    missing: [...raw.missing],
  };

  const DT: DeepTree = {
    snapshot: raw.readAt,
    sources: [
      `${FN}get-originality-r3-v3-markets-data`,
      `${FN}get-originality-markets-data`,
      `${FN}get-l2-markets-data`,
    ],
    chain: "OP Mainnet",
    originality: originalityRows(raw.round3), // [fn:get-originality-r3-v3-markets-data] upPrice/downPrice
    originalityR2: originalityRows(raw.round2), // [fn:get-originality-markets-data]
    dependencies: dependencies(raw), // [fn:get-l2-markets-data]
  };

  return { D: { deep }, DT, juror: j, readAt: raw.readAt, settlement: settlement(raw) };
}
