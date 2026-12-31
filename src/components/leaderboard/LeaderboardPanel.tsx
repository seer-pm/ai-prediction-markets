import MarketsPagination from "@/components/MarketsPagination";
import { Button, EmptyState, ErrorPanel, SegmentedControl, TextInput, type Option } from "@/components/ui";
import { Avatar } from "@/components/ui/Avatar";
import { useEnsNames } from "@/hooks/useEnsNames";
import { useProfiles } from "@/hooks/useProfiles";
import { SearchIcon } from "@/components/ui/icons";
import {
  fetchLeaderboardRank,
  useLeaderboard,
  type LeaderboardPeriod,
  type LeaderboardScope,
  type LeaderboardSort,
  type LeaderboardSortDir,
} from "@/hooks/useLeaderboard";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { getContest, LEADERBOARD_CONTESTS } from "@/utils/contests";
import { formatAddress } from "@/utils/format";
import { useEffect, useMemo, useRef, useState } from "react";
import { LeaderboardTable } from "./LeaderboardTable";
import { usd } from "./usd";

const PAGE_SIZE = 25;

const PERIODS: { id: LeaderboardPeriod; label: string }[] = [
  { id: "1d", label: "1D" },
  { id: "1w", label: "1W" },
  { id: "1m", label: "1M" },
  { id: "all", label: "All" },
];

/** Used in the card description so it never claims a ranking the table is not showing. */
const SORT_LABELS: Record<LeaderboardSort, string> = {
  pnl: "profit/loss",
  volume: "volume",
  roi: "ROI",
  score: "submission score",
};

/** The winner's sort tabs (P/L, Volume, ROI), plus Deep's submission score */
const SORTS: { id: LeaderboardSort; label: string }[] = [
  { id: "pnl", label: "P/L" },
  { id: "volume", label: "Volume" },
  { id: "roi", label: "ROI" },
  { id: "score", label: "Score" },
];
const MEDALS = ["gold", "silver", "bronze"];

const SCOPE_OPTIONS: Option[] = [
  { id: "global", text: "All contests" },
  ...LEADERBOARD_CONTESTS.map(({ id, label }) => ({ id, text: label })),
];

/** `?contest=<id>` (the contest page's "Top wallets in this contest" link), when it names a ranked contest */
function scopeFromUrl(): LeaderboardScope {
  const id = new URLSearchParams(window.location.search).get("contest");
  return id && LEADERBOARD_CONTESTS.some((c) => c.id === id) ? id : "global";
}

/** Keeps `?contest=` in step with the contest select, so the URL can be shared and Back returns to it */
function writeScopeToUrl(scope: LeaderboardScope) {
  try {
    const u = new URL(window.location.href);
    if (scope === "global") u.searchParams.delete("contest");
    else u.searchParams.set("contest", scope);
    window.history.replaceState(window.history.state, "", u);
  } catch {
    /* a sandboxed frame may refuse */
  }
}

function scopeLabel(scope: LeaderboardScope): string {
  return scope === "global" ? "All deep markets" : (getContest(scope)?.label ?? scope);
}

const PERIOD_WORDS: Record<LeaderboardPeriod, string> = { "1d": "last day", "1w": "last week", "1m": "last month", all: "all time" };

/** The winner's stamp format: 7 Dec 2026, 14:48 UTC */
function formatUpdatedAt(updatedAt: string | null | undefined): string | null {
  if (!updatedAt) return null;
  const parsed = new Date(updatedAt);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() === 0) return null;
  return (
    parsed.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC"
  );
}

/** The winner's clock glyph (SeerUI icon "clock", 14px) */
function ClockIcon() {
  return (
    <svg className="ef-icon ef-icon--14" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/**
 * Profit & loss ranking across the deep markets — the whole of the Leaderboard page.
 *
 * Every board, including `All deep markets`, comes from Seer's leaderboard (see
 * `netlify/functions/utils/seerLeaderboard.ts`); the Market dropdown below scopes it to one contest.
 * Everything is denominated in USD, which is what Seer materializes.
 */
export function LeaderboardPanel({ active = true }: { active?: boolean }) {
  const { account, tradeExecutor } = useTradeWalletStatus();

  const [scope, setScope] = useState<LeaderboardScope>(scopeFromUrl);
  // The view is kept alive while hidden: each time it is shown, the URL's ?contest= decides the
  // scope again (a link from a contest page opens on that contest)
  const urlScope = active ? scopeFromUrl() : null;
  const appliedUrlScope = useRef(urlScope);
  const [period, setPeriod] = useState<LeaderboardPeriod>("all");
  const [sortBy, setSortBy] = useState<LeaderboardSort>("pnl");
  const [sortDir, setSortDir] = useState<LeaderboardSortDir>("desc");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [highlightAddress, setHighlightAddress] = useState<string | undefined>();
  const [rankStatus, setRankStatus] = useState<"idle" | "loading" | "missing" | "error">("idle");
  const highlightRef = useRef<HTMLTableRowElement | null>(null);

  const query = useLeaderboard({
    scope,
    period,
    sortBy,
    sortDir,
    search,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });

  const total = query.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const ownAddresses = useMemo(
    () => [account, tradeExecutor].filter(Boolean) as string[],
    [account, tradeExecutor],
  );

  useEffect(() => {
    if (!highlightAddress) return;
    const frame = requestAnimationFrame(() => {
      highlightRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [highlightAddress, page, query.data?.rows]);

  const resetView = () => {
    setPage(1);
    setHighlightAddress(undefined);
    setRankStatus("idle");
  };

  useEffect(() => {
    if (urlScope === null || urlScope === appliedUrlScope.current) return;
    appliedUrlScope.current = urlScope;
    setScope(urlScope);
    setPage(1);
    setHighlightAddress(undefined);
    setRankStatus("idle");
  }, [urlScope]);

  const jumpToMyRank = async () => {
    if (!account) return;
    setRankStatus("loading");
    try {
      const result = await fetchLeaderboardRank(scope, period, account, sortBy, sortDir);
      if (result.rank === null) {
        setRankStatus("missing");
        setHighlightAddress(undefined);
        return;
      }
      setSearch("");
      setSearchInput("");
      setPage(Math.floor((result.rank - 1) / PAGE_SIZE) + 1);
      setHighlightAddress(account.toLowerCase());
      setRankStatus("idle");
    } catch {
      setRankStatus("error");
    }
  };

  const updatedAt = formatUpdatedAt(query.data?.updatedAt);

  // The winner's podium: the top three by P/L in the current filter, wallets in profit only
  const podiumQuery = useLeaderboard({ scope, period, sortBy: "pnl", sortDir: "desc", search: "", limit: 3, offset: 0 });
  const podium = (podiumQuery.data?.rows ?? []).filter((r) => Number.isFinite(r.pnl) && r.pnl >= 0.005).slice(0, 3);
  const podiumAddresses = useMemo(() => podium.map((r) => r.address), [podiumQuery.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const podiumEns = useEnsNames(podiumAddresses);
  const podiumProfiles = useProfiles(podiumAddresses);
  const podiumName = (address: string) => {
    const a = address.toLowerCase();
    return podiumProfiles[a]?.displayName || podiumEns[a] || null;
  };

  return (
    <main className="sa-main dp-lb">
      <header className="dp-intro">
        <h1 className="sa-h1">Leaderboard</h1>
        <p className="sa-lede">
          {scope === "global"
            ? `Every wallet that traded on Deep, ranked by ${SORT_LABELS[sortBy]}. Profit is in USD and counts what was sold and what is still held, at its value now.`
            : `Every wallet that traded in ${scopeLabel(scope)}, ranked by ${SORT_LABELS[sortBy]}, in USD.`}
        </p>
      </header>

      <div className="lb-controls">
        <SegmentedControl
          segments={PERIODS.map(({ id, label }) => ({ id, label }))}
          value={period}
          onChange={(id) => {
            setPeriod(id as LeaderboardPeriod);
            resetView();
          }}
        />
        <SegmentedControl
          segments={SORTS}
          value={sortBy}
          onChange={(id) => {
            setSortBy(id as LeaderboardSort);
            setSortDir("desc");
            resetView();
          }}
        />
        <label className="lb-contest">
          <span className="ef-sr-only">Contest</span>
          <span className="sa-select">
            <select
              className="ef-input"
              value={scope}
              onChange={(event) => {
                const next = event.target.value as LeaderboardScope;
                setScope(next);
                appliedUrlScope.current = next;
                writeScopeToUrl(next);
                resetView();
              }}
            >
              {SCOPE_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.text}
                </option>
              ))}
            </select>
          </span>
        </label>
        <form
          className="lb-search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
            resetView();
          }}
        >
          <TextInput
            type="search"
            aria-label="Search by address"
            placeholder="Search by address"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          <Button type="submit" iconLeft={<SearchIcon />}>
            Search
          </Button>
          {search && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSearch("");
                setSearchInput("");
                resetView();
              }}
            >
              Clear
            </Button>
          )}
        </form>
        {account && (
          <Button size="sm" loading={rankStatus === "loading"} onClick={() => void jumpToMyRank()}>
            Your rank
          </Button>
        )}
      </div>

      {rankStatus === "missing" && <p className="sa-notice" role="status">Your wallet has no ranked position here yet.</p>}
      {rankStatus === "error" && (
        <p className="sa-notice" role="alert">
          Your rank could not be looked up. Try again.
        </p>
      )}
      {query.error && (
        <ErrorPanel
          title="The leaderboard could not be loaded"
          error={query.error}
          onRetry={query.refetch}
          isRetrying={query.isFetching}
        />
      )}

      {podium.length > 0 && (
        <ol className="lb-podium" aria-label="Top three by P/L">
          {podium.map((r, i) => (
            <li key={r.address} className={`lb-pod lb-pod--${MEDALS[i]}`} style={{ ["--i" as string]: i }}>
              <span className="lb-pod-rank" aria-label={`Rank ${i + 1}`}>
                {i + 1}
              </span>
              <span className="lb-pod-who">
                <Avatar address={r.address} src={podiumProfiles[r.address.toLowerCase()]?.avatarUrl} size={20} />
                <span className={podiumName(r.address) ? "ef-truncate" : "ef-mono ef-truncate"} title={r.address}>
                  {podiumName(r.address) ?? formatAddress(r.address)}
                </span>
              </span>
              <span className="lb-pod-pnl">+{usd(r.pnl)}</span>
              <span className="lb-pod-meta">
                <span>
                  {r.roi != null && Number.isFinite(r.roi) ? `${Math.round(r.roi * 100)}%` : "-"} <span className="lb-pod-k">ROI</span>
                </span>
                <span>
                  {r.marketCount} <span className="lb-pod-k">{r.marketCount === 1 ? "market" : "markets"}</span>
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}

      {!query.error && (
        <LeaderboardTable
          rows={query.data?.rows ?? []}
          scope={scope}
          isLoading={query.isLoading}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={(nextSortBy, nextSortDir) => {
            setSortBy(nextSortBy);
            setSortDir(nextSortDir);
            resetView();
          }}
          ownAddresses={ownAddresses}
          highlightAddress={highlightAddress}
          highlightRef={highlightRef}
          emptyState={
            <EmptyState
              title={search ? "No wallet matches that address" : "No ranked wallets yet"}
              description={
                search
                  ? "Clear the search to see the full ranking."
                  : "The ranking appears once this market's trades are counted."
              }
            />
          }
        />
      )}

      <div className="lb-foot">
        <p className="lb-note" hidden={query.isLoading || (query.isError && !query.data)}>
          {search
            ? `${total} ${total === 1 ? "wallet matches" : "wallets match"}.`
            : `Showing ${Math.min(PAGE_SIZE, Math.max(0, total - (page - 1) * PAGE_SIZE))} of ${total} wallets, ${PERIOD_WORDS[period]}.`}
          {updatedAt && (
            <span className="ef-snap">
              <ClockIcon />
              Updated {updatedAt}
            </span>
          )}
          {scope !== "global" && (
            <a className="sa-link" href={`/contests/${encodeURIComponent(scope)}`}>
              Open the contest →
            </a>
          )}
        </p>
        {pageCount > 1 && (
          <MarketsPagination
            page={page}
            pageCount={pageCount}
            handlePageClick={({ selected }) => {
              setPage(selected + 1);
              setHighlightAddress(undefined);
            }}
          />
        )}
      </div>
    </main>
  );
}
