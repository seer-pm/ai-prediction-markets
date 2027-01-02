import { retryFailedReads } from "@/utils/retryReads";
import { LoadFailed, LoadingNote } from "@/components/LoadingNote";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Button, EmptyState } from "@/components/ui";
import ErrorBoundary from "@/components/ErrorBoundary";
import { ContestProvider } from "@/components/contest/ContestContext";
import type { CsvTrade, CsvTradeState } from "@/components/contest/contestState";
import { CsvTradeButton } from "@/components/contest/CsvTradeButton";
import type { HoldingsState, MineRows } from "@/components/contest/contestMine";
import { ReadinessRail } from "@/components/ReadinessRail";
import { CardWallet } from "@/components/trade/CardWallet";
import { LimitOrders } from "@/components/trade/LimitOrders";
import { OutcomeFacts, type PricedOutcome } from "@/components/trade/OutcomeFacts";
import { OutcomeTrade, type PickedOutcome } from "@/components/trade/OutcomeTrade";
import { useTradeMarket } from "@/hooks/useTradeMarket";
import { collateral, SEER_MARKETS_URL } from "@/utils/constants";
import { isEndedContest } from "@/utils/endedContests";
import { ENDED_PATH } from "@/utils/views";
import { useWalletStore } from "@/stores/walletStore";
import { areOwnMarkets, seerMarketUrl } from "@/utils/seerLinks";
import { itemPageOf } from "@/items/content";
import { dollars, ITEM_CONTESTS } from "@/items/contests";
import {
  closeSheetIn,
  dataVersion,
  initUI,
  listeners,
  makeDeep,
  openSheetIn,
  type TradeHook,
} from "./deepRuntime";
import { KeepTyped, restoreTyped, type Typed } from "./keepTyped";
import { useDeepEnvData } from "./useDeepEnv";

interface Props {
  contestId: string;
  finished: boolean;
  /** The contest's own panel: its prices over time, positions table and run actions */
  Component: ComponentType;
  active: boolean;
  navigate: (path: string) => void;
  /** Deep: the contest switcher, beside the winner's back link */
  switcher?: ReactNode;
}

/**
 * One contest: the winner's contest page (designs/infofi/deep/contest.html), drawn by the ported
 * deep.js pageContest() from live data. The winner's trade card holds Deep's own run controls
 * (ContestBar portals into it), and the contest's panel (chart over time, tables, dialogs) sits in
 * the page column after the winner's sections.
 *
 * The page's static markup is re-created whenever the contest or the query changes (the winner's
 * page functions run once per page load); the two hosts below live outside it so the panel and its
 * trade state survive.
 */
export function DeepContestPage({
  contestId,
  finished,
  Component,
  active,
  navigate,
  switcher,
}: Props) {
  const { data, error } = useDeepEnvData();
  const [cardHost] = useState(() => {
    const el = document.createElement("div");
    el.className = "dp-trade-host";
    return el;
  });
  const [appHost] = useState(() => {
    const el = document.createElement("div");
    el.className = "dp-app";
    return el;
  });
  const [switchHost] = useState(() => document.createElement("div"));
  // The steps before a first trade (connect, trade wallet, sUSDS), at the top of the trade card
  const [setupHost] = useState(() => {
    const el = document.createElement("div");
    el.className = "dp-setup-host";
    return el;
  });
  // First in the card: buying or selling the picked outcome alone
  const [oneHost] = useState(() => {
    const el = document.createElement("div");
    el.className = "dp-one-host";
    return el;
  });
  const [ordersHost] = useState(() => {
    const el = document.createElement("div");
    el.className = "dp-one-host";
    return el;
  });
  // Beside the contest's name: "Trade with CSV"
  const [csvHost] = useState(() => {
    const el = document.createElement("div");
    el.className = "dp-csv-host";
    return el;
  });
  const [picked, setPicked] = useState<PickedOutcome>();
  const [rows, setRows] = useState<PricedOutcome[]>([]);
  const [unit, setUnit] = useState("outcomes");
  const pickedRow = useRef<{ key?: string }>({});
  // What the picked outcome's own market allows: a form of its own, or only a look at it
  const isOpen = active && !finished;
  const {
    data: market,
    isLoading: isReadingMarket,
    isError: isMarketUnread,
    refetch: readMarketAgain,
  } = useTradeMarket(isOpen ? picked?.seer : undefined);
  const isUnread = isMarketUnread && market === undefined;
  const canTradeOne = !!market && areOwnMarkets(rows) && !market.isConditional && !market.isSettled;
  // While the next pick's market is read the card keeps the shape it had for the last one
  const [hasForm, setHasForm] = useState<boolean>();
  if (isOpen && picked && !isReadingMarket && !isUnread && hasForm !== canTradeOne) setHasForm(canTradeOne);
  // Beside the "traded" figure: the contest panel's volume refresh
  const [refreshHost] = useState(() => {
    const el = document.createElement("span");
    el.className = "dp-refresh-host";
    return el;
  });
  // Above the ranking: the contest panel's prices-over-time chart (ContestChart portals into it)
  const [chartHost] = useState(() => {
    const el = document.createElement("div");
    el.className = "dp-overtime";
    return el;
  });
  // The panel's per-row figures of the reader's (balance, target, difference), drawn by the ranking
  const mineRef = useRef<MineRows | null>(null);
  const treeRef = useRef<{ refresh: () => void } | null>(null);
  // Its "Mine" switch shows only what the trade wallet holds
  const [holdings] = useState(() => ({
    on: false,
    state: "off" as HoldingsState,
    get isOld() {
      return useWalletStore.getState().isUseOldWallet;
    },
    has: (row: { key: string }) => !!mineRef.current?.[row.key]?.some((cell) => cell.held),
    get count() {
      return Object.values(mineRef.current ?? {}).filter((cells) => cells.some((cell) => cell.held)).length;
    },
  }));
  const publishMine = useCallback(
    (rows: MineRows | null, state: HoldingsState = "off") => {
      mineRef.current = rows;
      holdings.state = state;
      treeRef.current?.refresh();
    },
    [holdings],
  );
  const [tradebar, setTradebar] = useState(false);
  const [title, setTitle] = useState<string | null>(null);

  // The query this page was opened with (?view=calibration); kept while the page is hidden
  const searchRef = useRef("");
  if (active) searchRef.current = window.location.search;
  // Redrawn when the data changes: the pool figures land shortly after the prices (src/infofi/live).
  // Only while the page is visible: deep.js sizes its charts by their measured width, which is 0
  // inside a hidden kept-alive view, so data that lands meanwhile is drawn when the page is shown
  // again (the "Original against dependencies" chart came back empty after a round trip).
  const [shown, setShown] = useState(active ? data : null);
  if (active && data && data !== shown) setShown(data);
  const key = `${finished}|${contestId}|${searchRef.current}|${dataVersion(shown)}`;

  const root = useRef<HTMLDivElement>(null);
  // What was typed in a search box, across a redraw (keepTyped.ts)
  const typed = useRef<Typed[]>([]);
  const onTyped = useCallback((now: Typed[]) => {
    const boxes = new Set(now.map((t) => t.box));
    typed.current = [...now, ...typed.current.filter((t) => !boxes.has(t.box))];
  }, []);
  const reopen = useRef<string | null>(null);
  // A page hidden with a sheet open would leave the sheet's scrim over the next page
  useEffect(() => {
    if (!active) closeSheetIn(root.current);
  }, [active]);
  // The "Trade with CSV" window is the panel's; only the page on screen shows it, and leaving closes it
  const [isCsvOpen, setIsCsvOpen] = useState(false);
  const [csvState, setCsvState] = useState<CsvTradeState>();
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) setIsCsvOpen(false);
    wasActive.current = active;
  }, [active]);
  const csv = useMemo<CsvTrade>(
    () => ({ isOpen: isCsvOpen && active, setOpen: setIsCsvOpen, report: setCsvState, state: csvState }),
    [isCsvOpen, active, csvState],
  );
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const trade: TradeHook = (target, model, o) => {
      // The winner's card: its shell, with Deep's run controls inside (see ContestBar)
      target.innerHTML = "";
      const card = document.createElement("section");
      card.className = "if-trade dp-trade";
      // The winner's card title; Deep's run controls sit inside it
      const title = "Trade";
      card.setAttribute("aria-label", title);
      // The winner's card head, then (ended contests) where its result stands, then Deep's controls
      // An ended contest can still wait for its result: "settled" only once every market says so
      const result =
        shown?.settlement?.[contestId] === "all"
          ? `This market has settled. Winning tokens redeem for ${collateral.symbol}.`
          : `This contest has ended. Winning tokens redeem for ${collateral.symbol} once the result is in.`;
      card.innerHTML =
        `<div class="if-trade-head"><h2 class="if-trade-title">${title}</h2>` +
        `<span class="if-trade-coll">${collateral.symbol} · <span class="if-chain" data-chain="10">OP Mainnet</span></span></div>` +
        (finished
          ? `<p class="if-trade-closed"><svg class="ef-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>` +
            `<span>${result}</span></p>`
          : "");
      card.append(oneHost, setupHost, cardHost, ordersHost);
      const seer = document.createElement("a");
      seer.className = "ef-btn ef-btn--ghost ef-btn--block dp-trade-seer";
      seer.target = "_blank";
      seer.rel = "noopener noreferrer";
      // The picked outcome's own market on Seer. Seer's list only while there is no row to point to:
      // the data is still loading, or the contest has no prices
      const label = (name?: string) => {
        const outcome = model?.outcomes?.find((x) => x.name === name) ?? model?.outcomes?.[0];
        setPicked(outcome?.seer && { name: outcome.on ?? outcome.name, seer: outcome.seer });
        if (!outcome?.seer) {
          seer.href = SEER_MARKETS_URL;
          seer.textContent = "Find these markets on Seer ↗";
          return;
        }
        seer.href = seerMarketUrl(outcome.seer);
        const what = document.createElement("span");
        what.className = "dp-trade-seer-name";
        what.textContent = what.title = outcome.on ?? outcome.name;
        seer.replaceChildren(finished ? "Open" : "Trade", what, "on Seer ↗");
      };
      label(o?.outcome);
      setRows(
        (model?.outcomes ?? []).flatMap(({ name, on, seer, price }) =>
          seer ? [{ name: on ?? name, label: name, price, seer }] : [],
        ),
      );
      if (o?.unit) setUnit(o.unit);
      card.appendChild(seer);
      target.appendChild(card);
      return {
        el: card,
        select: label,
        focus: () =>
          (
            target.querySelector<HTMLElement>(".dp-pick select") ?? card.querySelector<HTMLElement>("button, a, input")
          )?.focus(),
      };
    };
    const ls = listeners();
    // Until the live data is read (about 20 requests) and if the winner's page cannot be drawn,
    // the card still holds Deep's run controls and the panel its dialogs (audit D8)
    const shell = () => {
      const narrow = window.matchMedia("(max-width: 1023px)").matches;
      const target = el.querySelector<HTMLElement>(narrow ? "#dp-sheet-body" : "#dp-side");
      if (target) trade(target, null, undefined);
      const bar = el.querySelector<HTMLElement>("#dp-tradebar");
      if (bar && narrow) {
        bar.hidden = false;
        setTradebar(true);
      }
    };
    if (shown) {
      try {
        makeDeep(el, "contest", shown, trade, {
          contestId,
          navigate,
          setTitle,
          tradebar: setTradebar,
          listen: ls.listen,
          mine: (_id, row) => mineHTML(mineRef.current?.[row.key]),
          holdings,
          asked: (name) => {
            const usd = ITEM_CONTESTS[contestId]?.askedUsd?.[name];
            return usd === undefined ? undefined : dollars(usd);
          },
          pageOf: (name) => itemPageOf(contestId, name),
          picked: pickedRow.current,
          onTree: (t) => {
            treeRef.current = t;
          },
        }).pageContest();
      } catch (err) {
        console.error("Deep contest page:", err);
        const notice = el.querySelector<HTMLElement>("#dp-notice");
        if (notice) {
          notice.hidden = false;
          notice.textContent = "Part of this contest page could not be drawn. Your run controls are below.";
        }
      }
    }
    if (!cardHost.isConnected) shell();
    initUI(el);
    el.querySelector("#dp-csv-slot")?.appendChild(csvHost);
    el.querySelector("#dp-app-slot")?.appendChild(appHost);
    el.querySelector("#dp-overtime-slot")?.appendChild(chartHost);
    el.querySelector("#dp-switch-slot")?.appendChild(switchHost);
    el.querySelector("#dp-stats > div:nth-child(2) > dt")?.appendChild(refreshHost);
    // The trade sheet was open when new data redrew the page: open it again (a Details sheet's
    // content went with the old markup, so that one stays closed)
    if (reopen.current) {
      openSheetIn(el, reopen.current);
      reopen.current = null;
    }
    const stopRestoring = restoreTyped(el, typed);
    return () => {
      stopRestoring();
      treeRef.current = null;
      ls.off();
      reopen.current = closeSheetIn(el) === "dp-sheet" ? "dp-sheet" : null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, shown]);

  // Where the card only shows the picked outcome, the ways to it don't promise a trade. deep.js draws them
  // anew on every pick and redraw; what the market allows is known a moment later.
  useLayoutEffect(() => {
    if (finished || hasForm !== false) return;
    for (const id of ["dp-hint", "dp-trade-cta", "dp-tradebar-label"]) {
      const el = root.current?.querySelector(`#${id}`);
      if (el?.textContent) el.textContent = el.textContent.replace(/^Trade /, "See ").replace(/to trade it\.$/, "to see it.");
    }
  }, [finished, hasForm, picked, key, shown]);

  useEffect(() => {
    if (!active) return;
    if (title) document.title = title;
    document.body.classList.toggle("sa-has-tradebar", tradebar);
    return () => document.body.classList.remove("sa-has-tradebar");
  }, [active, title, tradebar]);

  return (
    <>
      <KeepTyped root={root} onTyped={onTyped}>
      <div ref={root} key={key} data-sheet-scope>
        <main className="sa-main dp-contest" aria-busy={!shown || undefined}>
          <div className="dp-backrow">
            <a className="sa-back" href={isEndedContest(contestId) ? ENDED_PATH : "/"}>
              {isEndedContest(contestId) ? "← Ended contests" : "← All contests"}
            </a>
            <div className="dp-switch-slot" id="dp-switch-slot"></div>
          </div>
          <p
            className="sa-notice dp-notice"
            id="dp-notice"
            role="status"
            hidden
          ></p>
          {!shown && !error && (
            <LoadingNote />
          )}
          {error && (
            <LoadFailed title="The contest could not be loaded" onRetry={retryFailedReads} />
          )}
          <header className="dp-head">
            <div className="dp-head-text">
              <p className="dp-status" id="dp-status"></p>
              <h1 className="sa-h1" id="dp-h1">
                Contest
              </h1>
              <p className="sa-lede" id="dp-q"></p>
            </div>
            <div className="dp-ctas">
              <div id="dp-csv-slot" className="dp-csv-slot"></div>
              {/* An ended contest has nothing left to run: its Run page link opens the redeem view there */}
              {finished && (
                <>
                  <a className="ef-btn ef-btn--primary ef-btn--pill" href="/run" id="dp-run">
                    Redeem your positions →
                  </a>
                  <a className="ef-btn ef-btn--neutral ef-btn--pill" href="/run" id="dp-csv">
                    Download CSV template
                  </a>
                </>
              )}
            </div>
          </header>
          <dl className="dp-stats" id="dp-stats"></dl>
          <div className="dp-layout">
            <div className="dp-treebox">
              <section
                className="dp-split"
                id="dp-split"
                aria-labelledby="dp-split-h"
                hidden
              ></section>
              {/* Deep: the contest's prices over time, every market on one chart */}
              <div id="dp-overtime-slot" className="dp-overtime-slot"></div>
              <section
                className="dp-ftc"
                id="dp-ft"
                aria-labelledby="dp-ft-h"
                hidden
              >
                <h2 className="sa-h2" id="dp-ft-h">
                  The funding tree
                </h2>
                <div id="dp-ft-host"></div>
              </section>
              <section className="dp-ranking" aria-labelledby="dp-tree-h">
                <div className="dp-tree-head">
                  <h2 className="sa-h2" id="dp-tree-h">
                    Ranking
                  </h2>
                  <div className="dp-tree-tools">
                    <div
                      className="ef-tabs t-tabs dp-view"
                      role="radiogroup"
                      aria-label="View"
                      id="dp-view"
                      hidden
                    >
                      <span className="t-tabs-pill" aria-hidden="true"></span>
                      <button
                        type="button"
                        className="t-tab"
                        role="radio"
                        aria-checked="true"
                        data-value="tree"
                      >
                        Ranking
                      </button>
                      <button
                        type="button"
                        className="t-tab"
                        role="radio"
                        aria-checked="false"
                        data-value="alt"
                        id="dp-view-alt"
                      >
                        Calibration
                      </button>
                    </div>
                    <button
                      type="button"
                      className="ef-btn ef-btn--secondary ef-btn--pill"
                      id="dp-trade-cta"
                    >
                      Trade a repository
                    </button>
                  </div>
                </div>
                <div id="dp-v-tree">
                  <p className="dp-hint" id="dp-hint"></p>
                  <div id="dp-legend"></div>
                  <div id="dp-tree"></div>
                </div>
                <div id="dp-v-alt" hidden></div>
              </section>
              <section className="dp-jury" id="dp-jury" hidden></section>
              {/* Deep: the contest's prices over time, your positions and the run's dialogs */}
              <div id="dp-app-slot" className="dp-app-slot"></div>
              <p className="dp-links" id="dp-links"></p>
            </div>
            <aside className="dp-side" id="dp-side" aria-label="Trade"></aside>
          </div>
        </main>
        <div className="sa-tradebar" id="dp-tradebar" hidden>
          <button
            type="button"
            className="ef-btn ef-btn--primary ef-btn--pill"
            data-sheet-open="dp-sheet"
          >
            <span id="dp-tradebar-label">Trade</span>
          </button>
        </div>
        <Sheet
          id="dp-sheet"
          title="Trade"
          extraClass="dp-sheet"
          bodyId="dp-sheet-body"
        />
        <Sheet id="dp-dv-sheet" title="Details" />
      </div>
      </KeepTyped>

      {switcher && createPortal(switcher, switchHost)}
      {createPortal(
        <ErrorBoundary
          fallback={(err) => (
            <EmptyState
              title="This contest could not be displayed"
              description={err.message}
              actions={
                <Button onClick={() => window.location.reload()}>
                  Reload the page
                </Button>
              }
            />
          )}
        >
          <ContestProvider
            finished={finished}
            contestId={contestId}
            rail={cardHost}
            publishMine={publishMine}
            csv={csv}
            refreshSlot={refreshHost}
            chartSlot={chartHost}
          >
            {/* The panel's own file; the page above it is drawn meanwhile */}
            <Suspense fallback={null}>
              <Component />
            </Suspense>
          </ContestProvider>
        </ErrorBoundary>,
        appHost,
      )}
      {createPortal(<CsvTradeButton csv={csv} finished={finished} />, csvHost)}
      {/* The three steps before a first trade, in the trade card, then what there is to trade with; nothing
          once it ended */}
      {!finished &&
        createPortal(
          <>
            <ReadinessRail variant="step" />
            <CardWallet />
          </>,
          setupHost,
        )}
      {active &&
        createPortal(
          !finished &&
            picked &&
            (canTradeOne ? (
              <OutcomeTrade picked={picked} market={market} />
            ) : isReadingMarket && hasForm !== false ? (
              <p className="dp-one-note dp-one-wait" role="status">Loading…</p>
            ) : (
              <OutcomeFacts picked={picked} rows={rows} market={market} unit={unit} csv={csv} onRetry={isUnread ? () => void readMarketAgain() : undefined} />
            )),
          oneHost,
        )}
      {/* Without figures too: an order has to be found, and cancelled, whatever the page can show */}
      {active && (shown || error) && createPortal(<LimitOrders rows={rows} />, ordersHost)}
    </>
  );
}

const escHTML = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);

/** One ranking row's line of the reader's figures (deep.js tree, env.mine) */
function mineHTML(cells: MineRows[string] | undefined): { html: string; text: string } | null {
  if (!cells?.length) return null;
  const html =
    '<span class="dp-you"><span class="dp-you-h">You</span>' +
    cells
      .map(
        (c) =>
          `<span class="dp-you-c${c.tone ? ` is-${c.tone}` : ""}"${c.title ? ` title="${escHTML(c.title)}"` : ""}>` +
          `<span class="dp-you-k">${escHTML(c.label)}</span> ${escHTML(c.value)}</span>`,
      )
      .join("") +
    "</span>";
  return { html, text: "yours: " + cells.map((c) => `${c.label} ${c.value}`).join(", ") };
}

function Sheet({
  id,
  title,
  extraClass,
  bodyId,
}: {
  id: string;
  title: string;
  extraClass?: string;
  bodyId?: string;
}) {
  return (
    <div
      className={
        "ef-sheet t-panel-slide" + (extraClass ? " " + extraClass : "")
      }
      id={id}
      aria-labelledby={id + "-h"}
      hidden
      data-open="false"
    >
      <span className="ef-sheet-grab" aria-hidden="true"></span>
      <div className="ef-sheet-head">
        <h2 className="ef-sheet-title" id={id + "-h"}>
          {title}
        </h2>
        <button
          type="button"
          className="ef-btn ef-btn--icon ef-btn--ghost ef-btn--sm"
          data-sheet-close
          aria-label="Close"
        >
          <svg
            className="ef-icon"
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      {bodyId ? <div id={bodyId}></div> : <div data-dv-body></div>}
    </div>
  );
}
