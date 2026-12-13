/**
 * Which markets feed each contest's volume and liquidity. Its own file, with relative imports, so
 * get-deep-snapshot can use it: a function bundle resolves "@/" only inside netlify/functions.
 */
import { L1_MARKET_ID, OCTANT_MARKET_ID } from "../../utils/constants";
import { ORIGINALITY_ROUND_3 } from "../../utils/originalityRounds";
import { ZCASH_NU7_MARKET_IDS } from "../../utils/zcashNu7Markets";
import type { DeepRaw } from "./sources";

/**
 * The parent market's repositories: l2MarketOutcomes without Invalid. A number, so the first screen
 * does not load that 180 KB list to count it (livePrices.test.ts keeps it right).
 */
export const L2_REPOSITORIES = 98;

const lc = (s: string) => s.toLowerCase();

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
  if (raw.l2) out["round2-l2"] = { ids: ids(raw.l2), unitPrice: 1 / L2_REPOSITORIES };
  // [app:components/tabs/L1Markets.tsx, OctantMarkets.tsx] one market each, sUSDS collateral
  out["round2-l1"] = { ids: [lc(L1_MARKET_ID)], unitPrice: 1 };
  out.octant = { ids: [lc(OCTANT_MARKET_ID)], unitPrice: 1 };
  // [app:components/tabs/ZcashMarkets.tsx, ZcashNu7Charts.tsx]
  if (raw.zcash) out.zcash = { ids: ids(raw.zcash), unitPrice: 1 };
  if (raw.zcashQ4) out["zcash-q4"] = { ids: ids(raw.zcashQ4), unitPrice: 1 };
  out["zcash-nu7"] = { ids: ZCASH_NU7_MARKET_IDS.map(lc), unitPrice: 1 };
  return out;
}

/** Every market the figures sum, once each */
export const chartMarketIds = (raw: DeepRaw): string[] =>
  [...new Set(Object.values(contestChartMarkets(raw)).flatMap((s) => s.ids))].sort();
