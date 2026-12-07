import { AccountLabel, Badge, TableSkeleton } from "@/components/ui";
import { useEnsNames } from "@/hooks/useEnsNames";
import { usePredictionScores } from "@/hooks/usePredictionScores";
import { useProfiles } from "@/hooks/useProfiles";
import type {
  LeaderboardApiRow,
  LeaderboardScope,
  LeaderboardSort,
  LeaderboardSortDir,
} from "@/hooks/useLeaderboard";
import { cn } from "@/utils/cn";
import {
  EM_DASH,
  MINUS,
  formatAmount,
  formatPercent,
  pluralize,
  preciseValue,
} from "@/utils/format";
import type { PredictionScore } from "@/utils/predictionSubmission";
import { memo, useMemo, type ReactNode, type RefObject } from "react";

/**
 * The ranking table itself — no filters, no fetching. Both the full leaderboard tab and the
 * compact per-contest card render this.
 */

/** Signed USD with an explicit glyph: colour is never the only channel (see index.css). */
function SignedAmount({ value }: { value: number }) {
  if (!Number.isFinite(value) || value === 0) return <span className="muted">{EM_DASH}</span>;
  const sign = value > 0 ? "+" : MINUS;
  return (
    <span>
      {sign}${formatAmount(Math.abs(value))}
    </span>
  );
}

function Roi({ value }: { value: number | null }) {
  if (value === null || !Number.isFinite(value)) return <span className="muted">{EM_DASH}</span>;
  const percent = value * 100;
  const sign = percent > 0 ? "+" : percent < 0 ? MINUS : "";
  return (
    <span className={percent > 0 ? "lb-pos" : percent < 0 ? "lb-neg" : undefined}>
      {sign}
      {formatPercent(Math.abs(percent))}%
    </span>
  );
}

/**
 * The wallet's latest leaderboard submission. "Pending" until one of its markets resolves — the
 * endpoint returns a score, never the predictions, so there is nothing more to show before then.
 */
function SubmissionScore({ value }: { value: PredictionScore | undefined }) {
  if (!value) return <span className="muted">{EM_DASH}</span>;
  const submitted = new Date(value.submittedAt).toLocaleString();
  if (value.score === null) {
    return (
      <span
        className="muted"
        title={`Submitted ${submitted} · ${pluralize(value.totalMarkets, "market")} · scored once they resolve`}
      >
        Pending
      </span>
    );
  }
  return (
    <span title={`${value.scoredMarkets} of ${value.totalMarkets} markets resolved · submitted ${submitted}`}>
      {value.score.toFixed(1)}
    </span>
  );
}

interface LeaderboardTableProps {
  rows: LeaderboardApiRow[];
  /** Which submission the Score column reads: the latest anywhere, or the latest in this contest. */
  scope: LeaderboardScope;
  isLoading: boolean;
  /** The column the ranking follows. The `#` column renumbers with it. */
  sortBy: LeaderboardSort;
  sortDir: LeaderboardSortDir;
  onSortChange: (sortBy: LeaderboardSort, sortDir: LeaderboardSortDir) => void;
  /** Addresses belonging to the connected user — their EOA and its trade executor. */
  ownAddresses?: string[];
  /** Row to scroll to after a "Your rank" jump. */
  highlightAddress?: string;
  highlightRef?: RefObject<HTMLTableRowElement | null>;
  /** Rendered in place of the table body when there are no rows. */
  emptyState: ReactNode;
  className?: string;
}

export const LeaderboardTable = memo(function LeaderboardTable({
  rows,
  scope,
  isLoading,
  sortBy,
  sortDir,
  onSortChange,
  ownAddresses = [],
  highlightAddress,
  highlightRef,
  emptyState,
  className,
}: LeaderboardTableProps) {
  // Above the early returns: hooks must run unconditionally. `rows` is empty in both of those
  // cases, so no lookup is issued.
  const addresses = useMemo(() => rows.map((row) => row.address), [rows]);
  const ensNames = useEnsNames(addresses);
  const profiles = useProfiles(addresses);
  const scores = usePredictionScores(addresses, scope);

  if (isLoading) {
    return (
      <div className="ef-table-wrap lb-table">
        <TableSkeleton rows={8} columns={6} />
      </div>
    );
  }

  if (rows.length === 0) {
    return <>{emptyState}</>;
  }

  const own = new Set(ownAddresses.filter(Boolean).map((address) => address.toLowerCase()));
  const highlight = highlightAddress?.toLowerCase();

  // The winner's P/L bar: each row's |P/L| against the page's largest
  const maxPnl = rows.reduce((m, r) => (Number.isFinite(r.pnl) ? Math.max(m, Math.abs(r.pnl)) : m), 0) || 1;

  return (
    <div className={cn("ef-table-wrap lb-table", className)}>
      <table className="ef-table">
        <caption className="ef-sr-only">Deep wallets by {sortBy === "pnl" ? "P/L" : sortBy}</caption>
        <thead>
          <tr>
            <th scope="col" className="num">
              #
            </th>
            <th scope="col">Wallet</th>
            <SortTh label="P/L" column="pnl" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
            <SortTh
              label="Volume"
              column="volume"
              sortBy={sortBy}
              sortDir={sortDir}
              onSortChange={onSortChange}
              // Conditional contests (Round 2 · L2, Originality) trade against a parent outcome
              // token, which has no pool against the collateral; Seer counts only the collateral leg.
              title="Gross traded notional in USD. Not yet available on the conditional contests (Round 2 · L2, Originality)."
            />
            <SortTh label="ROI" column="roi" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
            <th scope="col" className="num">
              Markets
            </th>
            <SortTh
              label="Score"
              column="score"
              sortBy={sortBy}
              sortDir={sortDir}
              onSortChange={onSortChange}
              title="Score of the wallet's latest leaderboard submission, 0–100, higher is better: 100 × (1 − average absolute error) against how each predicted market resolved, so 88 means off by 12 points on average. Predictions stay hidden until their markets end."
            />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const address = row.address.toLowerCase();
            const isOwn = own.has(address);
            const isHighlighted = !!highlight && address === highlight;
            const p = row.pnl;
            const w = Number.isFinite(p) ? Math.abs(p) / maxPnl : 0;
            return (
              <tr
                key={row.address}
                ref={isHighlighted ? highlightRef : undefined}
                className={cn(isOwn && "lb-own", isHighlighted && "lb-hit")}
                style={{ ["--i" as string]: i }}
              >
                <td className="num">{row.rank}</td>
                <td>
                  <span className="lb-wallet">
                    <AccountLabel address={row.address} name={ensNames[address]} profile={profiles[address]} />
                    {row.mergedWallets && row.mergedWallets.length > 0 && (
                      <span className="lb-merged">{row.mergedWallets.length + 1} wallets</span>
                    )}
                    {isOwn && <Badge tone="neutral">You</Badge>}
                  </span>
                </td>
                <td className={cn("num lb-pl-td", p > 0 ? "lb-pos" : p < 0 ? "lb-neg" : "")} title={preciseValue(row.pnl)}>
                  <span className="lb-pl">
                    <SignedAmount value={row.pnl} />
                    <span className="lb-plbar" aria-hidden="true">
                      <i style={{ ["--w" as string]: w.toFixed(4) }} />
                    </span>
                  </span>
                </td>
                <td className="num" title={preciseValue(row.volume)}>
                  {Number.isFinite(row.volume) && row.volume > 0 ? `$${formatAmount(row.volume)}` : EM_DASH}
                </td>
                <td className="num" title={preciseValue(row.roi)}>
                  <Roi value={row.roi} />
                </td>
                <td className="num">{Number.isFinite(row.marketCount) ? row.marketCount : EM_DASH}</td>
                <td className="num">
                  <SubmissionScore value={scores[address]} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});

/** A sortable header in the winner's table (.ef-sort); a fresh column starts on its high end */
function SortTh({
  label,
  column,
  sortBy,
  sortDir,
  onSortChange,
  title,
}: {
  label: string;
  column: LeaderboardSort;
  sortBy: LeaderboardSort;
  sortDir: LeaderboardSortDir;
  onSortChange: (sortBy: LeaderboardSort, sortDir: LeaderboardSortDir) => void;
  title?: string;
}) {
  const active = sortBy === column;
  return (
    <th
      scope="col"
      className={cn("num", active && "is-sorted")}
      title={title}
      aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="ef-sort" onClick={() => onSortChange(column, active && sortDir === "desc" ? "asc" : "desc")}>
        {label}
        <span className="ef-sort-ic" aria-hidden="true">
          <svg className="ef-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: active ? 1 : 0.35, transform: active && sortDir === "asc" ? "rotate(180deg)" : undefined }}>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </span>
      </button>
    </th>
  );
}
