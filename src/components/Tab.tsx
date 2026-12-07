import { DeepContestPage } from "@/infofi/DeepContestPage";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useContestTabStore } from "@/stores/contestTabStore";
import { useEffect, useState } from "react";
import { ARCHIVED_TABS, DEFAULT_TAB, LIVE_TABS, TABS, isOpenableContest } from "./contestTabs";

interface TabProps {
  /** The contest the URL names; null or unknown falls back to the last one opened, then Round 3. */
  contestId: string | null;
  /** Switch contest. `replace` rewrites the current history entry rather than adding one. */
  onSelectContest: (contestId: string, options?: { replace?: boolean }) => void;
  /** In-app navigation, for the page's own links */
  navigate: (path: string) => void;
  /** Whether the contest view is the one on screen */
  active: boolean;
}

/**
 * One contest's page: the winner's contest page (src/infofi/DeepContestPage), with the contest's
 * own panel and run actions inside it. "← All contests" leads to the index, which lists them all.
 *
 * Each panel mounts the first time it is shown and then stays mounted, hidden, so moving to
 * another contest and back keeps an in-progress trade and its local state.
 */
export const Tab = ({ contestId, onSelectContest, navigate, active }: TabProps) => {
  const [storedTab, setStoredTab] = useLocalStorage<string>("active-contest", DEFAULT_TAB);
  const activeTab = isOpenableContest(contestId)
    ? contestId
    : isOpenableContest(storedTab)
      ? storedTab
      : DEFAULT_TAB;

  const [visited, setVisited] = useState<Set<string>>(() => new Set([activeTab]));
  if (!visited.has(activeTab)) setVisited(new Set([...visited, activeTab]));

  useEffect(() => {
    if (storedTab !== activeTab) setStoredTab(activeTab);
  }, [activeTab, storedTab, setStoredTab]);

  // The URL named nothing usable (`/contests`, a typo, the incorrect set): show where we landed.
  useEffect(() => {
    if (active && contestId !== activeTab) onSelectContest(activeTab, { replace: true });
  }, [active, contestId, activeTab, onSelectContest]);

  /**
   * Somewhere else asked for a contest: today the wallet board, pointing at an unclaimed payout.
   * Routed through the same navigation as a pick from the switcher, and consumed immediately so
   * it fires once rather than on every render.
   */
  const requestedTab = useContestTabStore((state) => state.requestedTab);
  const clearRequest = useContestTabStore((state) => state.clearRequest);
  useEffect(() => {
    if (!requestedTab) return;
    clearRequest();
    // A contest hidden from the switcher has no panel to show, so honouring it would blank the page.
    if (isOpenableContest(requestedTab)) onSelectContest(requestedTab);
  }, [requestedTab, clearRequest, onSelectContest]);

  return (
    <>
      {TABS.map(({ id, Component, finished }) =>
        visited.has(id) ? (
          <div key={id} style={{ display: id === activeTab ? "block" : "none" }}>
            <DeepContestPage
              contestId={id}
              finished={finished}
              Component={Component}
              active={active && id === activeTab}
              navigate={navigate}
              switcher={<ContestSwitcher activeTab={activeTab} onSelect={(next) => onSelectContest(next)} />}
            />
          </div>
        ) : null,
      )}
    </>
  );
};

/** Any other contest, live ones first: a native select in the winner's field style (.sa-select) */
export function ContestSwitcher({ activeTab, onSelect }: { activeTab: string; onSelect: (id: string) => void }) {
  return (
    <label className="dp-switch">
      <span className="ef-sr-only">Switch contest</span>
      <span className="sa-select">
        <select className="ef-input" value={activeTab} onChange={(e) => onSelect(e.target.value)} aria-label="Switch contest">
          <optgroup label="Live">
            {LIVE_TABS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Ended">
            {ARCHIVED_TABS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </optgroup>
        </select>
      </span>
    </label>
  );
}
