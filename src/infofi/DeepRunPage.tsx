import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ReadinessRail } from "@/components/ReadinessRail";
import { dataVersion, initUI, listeners, makeDeep } from "./deepRuntime";
import { useDeepEnvData } from "./useDeepEnv";
import type { DeepLive, Settlement } from "./live/types";
import { RunEndedView } from "./RunEndedView";
import type { PredictionFile } from "@/stores/runRequestStore";
import { agentCanJoin, firstRunContest, runWayFor, runWayIn, type RunWay } from "@/utils/agentContests";
import { TAB_CONTESTS, type Contest } from "@/utils/contests";
import { RunAgentView } from "./RunAgentView";
import { RunWays } from "./RunWays";

/** The contest an address opens before the prices are in: the one it names, or the page's first */
function askedContest(): Contest | undefined {
  const all = TAB_CONTESTS as readonly Contest[];
  const named = all.find((c) => c.id === new URLSearchParams(window.location.search).get("id"));
  return named ?? all.find((c) => c.id === firstRunContest());
}

/** How far a contest's result is in. Dev only: `?settled=none|some|all` stands in for it. */
function settlementOf(data: DeepLive | null, id: string): Settlement | undefined {
  if (import.meta.env.DEV) {
    const v = new URLSearchParams(window.location.search).get("settled");
    if (v === "none" || v === "some" || v === "all") return v;
  }
  return data?.settlement?.[id];
}

interface Props {
  active: boolean;
  navigate: (path: string) => void;
  /** Opens a contest; `run` with this file loaded there, or its upload dialog open when there is none */
  onOpenContest: (contestId: string, options?: { run?: boolean; file?: PredictionFile }) => void;
}

/**
 * Two ways to take part, picked at the top and kept in the address (`?with=agent|csv`): the person's
 * own agent with the deep-contests skill (RunAgentView), and the CSV upload. The first opens where
 * the skill's script can trade the contest, the second where it can't (see `@/utils/agentContests`).
 *
 * The upload is the winner's Run page (designs/infofi/deep/run.html), drawn by the ported deep.js
 * pageRun(). It stays in the page while the other way is open, with the file it was given. Steps 1 and 2 read the file in this browser and draw it against the market. Steps 3 and 4 hand
 * over to the contest, whose run panel is where Deep trades and redeems.
 *
 * A contest that has ended gets none of the steps, only the redeem part (RunEndedView): whether its
 * result is in, what the connected wallet holds, and the way to its Redeem.
 */
export function DeepRunPage({ active, navigate, onOpenContest }: Props) {
  const { data, error } = useDeepEnvData();
  // Redrawn when the data changes: the pool figures land shortly after the prices (src/infofi/live)
  const [shown, setShown] = useState(data);
  if (data && data !== shown) setShown(data);
  const searchRef = useRef("");
  // The ?id= the select writes is the page's own: it must not re-mount the page (and drop the
  // select's focus) when the ended view re-renders it. Only a search the page did not set does.
  const ownSearch = useRef<string | null>(null);
  const redraws = useRef(0);
  // The contest picked in the select. One that has ended gets the redeem view instead of the steps,
  // whichever way the page was reached (/run?id=<ended>, the select, a contest page's link)
  const [pickedId, setPickedId] = useState<string | null>(null);
  // The way the reader asked for, if any; else it follows the contest
  const [askedWay, setAskedWay] = useState<RunWay | null>(() => runWayIn(window.location.search));
  if (active && window.location.search !== ownSearch.current) {
    const search = window.location.search;
    // A link to another contest than the one on screen, back at an address this page was opened with
    const id = new URLSearchParams(search).get("id");
    if (ownSearch.current !== null && search === searchRef.current && id && id !== pickedId) redraws.current += 1;
    searchRef.current = search;
    ownSearch.current = null;
    if (runWayIn(search) !== askedWay) setAskedWay(runWayIn(search));
  }
  // deep.js reads ?id= from the address bar, so a redraw made while another page is showing (the
  // pool figures landing) draws the wrong contest: it is drawn again once this page is shown.
  const activeRef = useRef(active);
  activeRef.current = active;
  const drawnHidden = useRef(false);
  if (active && drawnHidden.current) {
    drawnHidden.current = false;
    redraws.current += 1;
  }
  const key = `${searchRef.current}|${dataVersion(shown)}|${redraws.current}`;
  const [readyHost] = useState(() => document.createElement("div"));
  const root = useRef<HTMLElement>(null);

  const endedContests = (shown?.D.deep.contests ?? []).filter((c) => c.status === "ended" && !c.hiddenFromSwitcher);
  const ended = endedContests.find((c) => c.id === pickedId);
  const settlement = ended && settlementOf(shown, ended.id);

  // The two ways do not wait for the prices: the agent's needs none, and is there if they never come
  const early = pickedId === null ? askedContest() : undefined;
  const contest = shown
    ? shown.D.deep.contests.find((c) => c.id === (pickedId ?? early?.id) && c.status !== "ended")
    : early?.finished
      ? undefined
      : early;
  const way = runWayFor(contest?.id, askedWay);
  /** The file read last (deep.js puts it back after a redraw) */
  const [keep] = useState<{ file?: unknown }>({});

  /** Writes to the address without a re-mount: see `ownSearch` */
  const setAddress = (change: (query: URLSearchParams) => void) => {
    try {
      const url = new URL(window.location.href);
      change(url.searchParams);
      history.replaceState(null, "", url);
    } catch {
      /* the address stays as it was */
    }
    ownSearch.current = window.location.search;
  };
  const pickWay = (next: RunWay) => {
    setAddress((query) => query.set("with", next));
    setAskedWay(next);
  };
  /** Another contest was picked, and is in the address: one the agent can't join opens the upload */
  const contestPicked = (id: string) => {
    setAddress((query) => {
      if (query.get("with") === "agent" && !agentCanJoin(id)) query.delete("with");
    });
    setAskedWay(runWayIn(window.location.search));
    setPickedId(id);
  };
  const pickContest = (id: string) => {
    const select = root.current?.querySelector<HTMLSelectElement>("#rn-contest");
    if (!select || ![...select.options].some((o) => o.value === id)) return navigate(`/run?id=${encodeURIComponent(id)}`);
    select.value = id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !shown) return;
    if (!activeRef.current) drawnHidden.current = true;
    const ls = listeners();
    makeDeep(el, "run", shown, undefined, {
      navigate,
      listen: ls.listen,
      runIn: (id: string, file?: PredictionFile) => onOpenContest(id, { run: true, file }),
      openContest: (id: string) => onOpenContest(id),
      firstContest: firstRunContest(),
      keep,
    } as never).pageRun();
    el.querySelectorAll<HTMLElement>(":scope > [data-drawn]").forEach(initUI);
    el.querySelector("#rn-ready-slot")?.appendChild(readyHost);

    const sel = el.querySelector<HTMLSelectElement>("#rn-contest");
    const pick = el.querySelector<HTMLElement>(".rn-pick");
    if (sel && pick) {
      const contests = shown.D.deep.contests;
      // deep.js only offers contests that take a file. An ended one without (Round 1) still has
      // its redeem view: by its link, and in the select while that link is open.
      const asked = new URLSearchParams(window.location.search).get("id"); // what pageRun() read
      const askedEnded = contests.find((c) => c.id === asked && c.status === "ended" && !c.hiddenFromSwitcher);
      if (askedEnded && !askedEnded.csv) {
        const opt = document.createElement("option");
        opt.value = askedEnded.id;
        opt.textContent = `${askedEnded.label} · ended`;
        sel.appendChild(opt);
        sel.value = askedEnded.id;
        const notice = el.querySelector<HTMLElement>("#rn-notice");
        if (notice) notice.hidden = true; // deep.js: "… takes no prediction file. Showing …"
      }
      setPickedId(sel.value);
      // A change deep.js handles redraws its steps and sets ?id; this runs after it and marks that
      // search as the page's own, so the re-render it causes does not re-mount the page.
      ls.listen(sel, "change", () => contestPicked(sel.value));
      // One deep.js cannot draw (no file format) never reaches it: capture phase, on the label
      const noFile: EventListener = (e) => {
        const c = contests.find((x) => x.id === sel.value);
        if (!c || c.csv) return;
        e.stopPropagation();
        setAddress((query) => query.set("id", c.id));
        contestPicked(c.id);
      };
      pick.addEventListener("change", noFile, true);
      const off = ls.off;
      return () => {
        pick.removeEventListener("change", noFile, true);
        off();
      };
    }
    return ls.off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, shown]);

  return (
    <>
      {/* What deep.js draws is keyed, so a redraw starts from fresh markup. The two ways are not: they stay
          put, with a half-made press or selection, when the prices land. */}
      <main className="sa-main dp-run" ref={root} aria-busy={!shown || undefined}>
        <Fragment key={`head|${key}`}>
          <header className="dp-intro" data-drawn>
            <h1 className="sa-h1">Trade with your AI agent.</h1>
            {ended ? (
              <p className="sa-lede">This contest has ended, so there is nothing left to run. All that is left is redeeming what you hold.</p>
            ) : (
              <p className="sa-lede">Let your AI agent take part in a contest, or upload your predictions.</p>
            )}
            <label className="rn-pick">
              <span className="ef-field-label">Contest</span>
              <span className="sa-select">
                <select className="ef-input" id="rn-contest" data-always></select>
              </span>
            </label>
          </header>
          <p className="sa-notice" id="rn-notice" role="status" hidden></p>
        </Fragment>
        {!shown && !error && (
          <p className="sa-notice dp-loading" role="status">
            Reading the live prices from the markets…
          </p>
        )}
        {error && (
          <p className="sa-notice" role="alert">
            The contests could not be loaded. Check your connection and reload the page.
          </p>
        )}
        {ended && (
          <RunEndedView contest={ended} settlement={settlement} onOpenContest={(id) => onOpenContest(id)} />
        )}
        {contest && (
          <>
            <RunWays way={way} contestId={contest.id} onPick={pickWay} />
            <div role="tabpanel" id="rn-with-agent" aria-labelledby="rn-way-agent" hidden={way !== "agent"}>
              <RunAgentView contest={contest} onPickContest={pickContest} onUpload={() => pickWay("csv")} />
            </div>
          </>
        )}
        {/* The steps stay in the page while hidden: deep.js binds them when it draws */}
        <div key={`flow|${key}`} className="rn-flow" data-drawn id="rn-with-csv" role="tabpanel" aria-labelledby="rn-way-csv" hidden={!!ended || (!!contest && way !== "csv")}>
          <ol className="rn-steps" aria-label="Steps">
            <li className="rn-step" data-step="1">
              <span className="rn-n">1</span>Upload CSV
            </li>
            <li className="rn-step" data-step="2">
              <span className="rn-n">2</span>Preview
            </li>
            <li className="rn-step" data-step="3">
              <span className="rn-n">3</span>Run
            </li>
            <li className="rn-step" data-step="4">
              <span className="rn-n">4</span>Redeem
            </li>
          </ol>
          <section className="rn-panel" data-step="1" id="rn-panel-1" aria-labelledby="rn-h1">
            <h2 className="sa-h2" id="rn-h1">
              <span className="rn-n">1</span>Upload your predictions
            </h2>
            <p id="rn-desc"></p>
            <div className="rn-grid">
              <div>
                <label className="rn-drop" id="rn-drop">
                  <input className="ef-sr-only" type="file" id="rn-file" accept=".csv,text/csv,text/plain" />
                  <svg className="ef-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 15V4M7 9l5-5 5 5M5 20h14" />
                  </svg>
                  <span>
                    <b>Choose a CSV file</b> or drop it here
                  </span>
                  <span className="rn-sub">Read in this browser. Nothing is uploaded.</span>
                </label>
                <button type="button" className="ef-btn ef-btn--neutral ef-btn--pill ef-btn--sm rn-sample" id="rn-sample">
                  Use the example rows
                </button>
                <p className="ef-error rn-err" id="rn-err" role="alert" hidden></p>
                <p className="rn-result" id="rn-result" aria-live="polite"></p>
              </div>
              <div>
                <p className="ef-label">Columns</p>
                <code className="rn-cols" id="rn-cols"></code>
                <p className="ef-label rn-ex-label">Example</p>
                <pre className="rn-example" id="rn-example" tabIndex={0} aria-label="Example rows"></pre>
              </div>
            </div>
            <p className="sa-notice" id="rn-ended" hidden></p>
          </section>
          <section className="rn-panel" data-step="2" id="rn-panel-2" aria-labelledby="rn-h2">
            <h2 className="sa-h2" id="rn-h2">
              <span className="rn-n">2</span>Your file against the market
            </h2>
            <p className="dp-hint">Hollow bars are your numbers, solid bars the market&apos;s.</p>
            <div id="rn-legend"></div>
            <div id="rn-tree"></div>
            <div id="rn-gaps"></div>
            <button type="button" className="ef-btn ef-btn--primary ef-btn--pill" id="rn-to-3">
              Continue to the run
            </button>
          </section>
          <section className="rn-panel" data-step="3" id="rn-panel-3" aria-labelledby="rn-h3">
            <h2 className="sa-h2" id="rn-h3">
              <span className="rn-n">3</span>Run the strategy{" "}
              <button type="button" className="ef-badge ef-badge--violet ef-hit" id="rn-strat-tip" data-always data-tip="">
                the steps
              </button>
            </h2>
            <ol className="rn-strat" id="rn-strat"></ol>
            <p className="rn-wallet" id="rn-wallet"></p>
            {/* Deep: the wallet steps before a first run (nothing once you are through) */}
            <div id="rn-ready-slot"></div>
            <div className="rn-run">
              <button type="button" className="ef-btn ef-btn--primary ef-btn--pill" id="rn-go">
                Run it in the contest →
              </button>
            </div>
            <ol className="rn-states" id="rn-states" aria-label="What a run goes through"></ol>
            <details className="rn-errs">
              <summary data-always>What can stop a run</summary>
              <ul id="rn-errors"></ul>
            </details>
          </section>
          <section className="rn-panel" data-step="4" id="rn-panel-4" aria-labelledby="rn-h4">
            <h2 className="sa-h2" id="rn-h4">
              <span className="rn-n">4</span>
              <span id="rn-redeem-h">Redeem</span>
            </h2>
            <p id="rn-redeem-p"></p>
            <div className="rn-run">
              <button type="button" className="ef-btn ef-btn--secondary ef-btn--pill" id="rn-redeem">
                Redeem
              </button>
            </div>
          </section>
        </div>
      </main>
      {createPortal(<ReadinessRail />, readyHost)}
    </>
  );
}
