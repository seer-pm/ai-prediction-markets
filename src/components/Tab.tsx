import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Badge, Button, Card, EmptyState, StatusDot } from "@/components/ui";
import { CheckIcon, ChevronDownIcon } from "@/components/ui/icons";
import { ContestProvider } from "./contest/ContestContext";
import ErrorBoundary from "./ErrorBoundary";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useContestTabStore } from "@/stores/contestTabStore";
import { cn } from "@/utils/cn";
import { collateral } from "@/utils/constants";
import { CONTEST_COPY } from "@/utils/contestCopy";
import { useEffect, useState } from "react";
import { ARCHIVED_TABS, DEFAULT_TAB, LIVE_TABS, TABS, isOpenableContest } from "./contestTabs";
import { ReadinessRail } from "./ReadinessRail";
import { SeerPromo } from "./SeerPromo";

interface TabProps {
  /** The contest the URL names; null or unknown falls back to the last one opened, then Round 3. */
  contestId: string | null;
  /** Switch contest. `replace` rewrites the current history entry rather than adding one. */
  onSelectContest: (contestId: string, options?: { replace?: boolean }) => void;
  onOpenIndex?: () => void;
}

/**
 * One contest's workspace (InfoFi's contest page): a header naming the contest and what it asks,
 * a switcher to any other contest, and the contest's own panel beside a rail with its run actions.
 *
 * Each panel mounts the first time it is shown and then stays mounted, hidden, so moving to
 * another contest and back keeps an in-progress trade and its local state.
 */
export const Tab = ({ contestId, onSelectContest, onOpenIndex }: TabProps) => {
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
    if (contestId !== activeTab) onSelectContest(activeTab, { replace: true });
  }, [contestId, activeTab, onSelectContest]);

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

  // One rail element per panel, so a hidden panel's actions stay with it.
  const [rails, setRails] = useState<Record<string, HTMLElement | null>>({});
  const railRef = (id: string) => (el: HTMLElement | null) => {
    if (el && rails[id] !== el) setRails((prev) => ({ ...prev, [id]: el }));
  };

  const active = TABS.find((tab) => tab.id === activeTab)!;
  const copy = CONTEST_COPY[active.id];

  return (
    <div className="w-full">
      {onOpenIndex && (
        <button
          type="button"
          onClick={onOpenIndex}
          className="-ml-1 inline-flex min-h-11 cursor-pointer items-center gap-1.5 px-1 text-data text-ink-3 transition-colors hover:text-ink"
        >
          <span aria-hidden>←</span> All contests
        </button>
      )}

      <div className="mt-2 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {active.finished ? (
              <Badge>Ended</Badge>
            ) : (
              <Badge tone="long">
                <StatusDot tone="long" pulse className="size-1.5" />
                Live
              </Badge>
            )}
            <span className="inline-flex items-center gap-1.5 text-label text-ink-3">
              <span aria-hidden className="size-1.5 rounded-full bg-chain-op" />
              OP Mainnet
            </span>
            <span className="text-label text-ink-3">{collateral.symbol}</span>
          </div>
          <h1 className="mt-3 text-display font-medium">{active.label}</h1>
          {copy && <p className="mt-2 max-w-[60ch] text-lede text-ink-3">{copy.question}</p>}
        </div>

        <ContestSwitcher activeTab={activeTab} onSelect={(id) => onSelectContest(id)} />
      </div>

      <div className="mt-8">
        {TABS.map(({ id, Component, finished }) =>
          visited.has(id) ? (
            <div
              key={id}
              style={{ display: id === activeTab ? "block" : "none" }}
              className="space-y-6"
            >
              {/* The three steps before a first trade. Renders nothing once you are through, and
                  nothing on a contest that has ended: there is no trading left to get ready for. */}
              {!finished && <ReadinessRail />}

              {/* InfoFi's contest page: the panel's first card (its chart) beside the run rail,
                  everything after it (the ranking table above all) at full width below. The
                  wrapper is `display: contents` so the panel's own cards are the grid's items;
                  the placement rules are `.workspace` in index.css. */}
              <div className="workspace grid items-start gap-6">
                <div className="contents">
                  {/* One contest crashing shouldn't take the whole app with it. */}
                  <ErrorBoundary
                    fallback={(error) => (
                      <Card>
                        <EmptyState
                          title="This contest could not be displayed"
                          description={error.message}
                          actions={
                            <Button onClick={() => window.location.reload()}>
                              Reload the page
                            </Button>
                          }
                        />
                      </Card>
                    )}
                  >
                    <ContestProvider finished={finished} contestId={id} rail={rails[id] ?? null}>
                      <Component />
                    </ContestProvider>
                  </ErrorBoundary>

                  {/* Outside the boundary, so a crashing contest still leaves the way out to Seer.
                      A finished contest has no trading left to send anyone to. */}
                  {!finished && <SeerPromo />}
                </div>

                {/* Filled by the contest's `ContestBar` through a portal. First on a phone, so
                    the run actions are not buried under a 98-row table. */}
                <aside ref={railRef(id)} className="empty:hidden" />
              </div>
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
};

function ContestSwitcher({
  activeTab,
  onSelect,
}: {
  activeTab: string;
  onSelect: (id: string) => void;
}) {
  const item = (tab: (typeof TABS)[number]) => {
    const active = activeTab === tab.id;
    return (
      <DropdownMenu.Item
        key={tab.id}
        onSelect={() => onSelect(tab.id)}
        className={cn(
          "flex min-h-10 cursor-pointer items-center gap-2 px-3 py-2 text-body outline-none transition-colors data-[highlighted]:bg-primary-bg",
          active ? "text-ink" : "text-ink-2",
        )}
      >
        <span className="w-4 shrink-0 text-primary">{active && <CheckIcon />}</span>
        {tab.label}
        {!tab.finished && <StatusDot tone="long" className="ml-auto size-1.5" />}
      </DropdownMenu.Item>
    );
  };

  return (
    // Radix locks body scroll in modal mode; that shift is what flashed.
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 self-start rounded-full bg-surface px-4 text-body font-medium text-ink shadow-card transition-shadow hover:shadow-card-hover lg:self-auto">
        Switch contest
        <ChevronDownIcon className="text-ink-3" />
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 min-w-64 overflow-hidden rounded-lg bg-overlay py-1 shadow-pop"
        >
          <DropdownMenu.Label className="px-3 pt-2 pb-1 text-label text-ink-3">Live</DropdownMenu.Label>
          {LIVE_TABS.map(item)}
          <DropdownMenu.Separator className="my-1 h-px bg-rule" />
          <DropdownMenu.Label className="px-3 pt-2 pb-1 text-label text-ink-3">
            Ended contests
          </DropdownMenu.Label>
          {ARCHIVED_TABS.map(item)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
