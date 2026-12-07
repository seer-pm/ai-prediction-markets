import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ReadinessRail } from "@/components/ReadinessRail";
import { dataVersion, initUI, listeners, makeDeep } from "./deepRuntime";
import { useDeepEnvData } from "./useDeepEnv";

interface Props {
  active: boolean;
  navigate: (path: string) => void;
  /** Opens a contest; `upload` also opens its upload dialog there */
  onOpenContest: (contestId: string, options?: { upload?: boolean }) => void;
}

/**
 * The winner's Run page (designs/infofi/deep/run.html), drawn by the ported deep.js pageRun().
 * Steps 1 and 2 read the file in this browser and draw it against the market. Steps 3 and 4 hand
 * over to the contest, whose run panel is where Deep trades and redeems.
 */
export function DeepRunPage({ active, navigate, onOpenContest }: Props) {
  const { data, error } = useDeepEnvData();
  // Redrawn when the data changes: the pool figures land shortly after the prices (src/infofi/live)
  const [shown, setShown] = useState(data);
  if (data && data !== shown) setShown(data);
  const searchRef = useRef("");
  if (active) searchRef.current = window.location.search;
  const key = `${searchRef.current}|${dataVersion(shown)}`;
  const [readyHost] = useState(() => document.createElement("div"));
  const root = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !shown) return;
    const ls = listeners();
    makeDeep(el, "run", shown, undefined, {
      navigate,
      listen: ls.listen,
      runIn: (id: string) => onOpenContest(id, { upload: true }),
      openContest: (id: string) => onOpenContest(id),
    } as never).pageRun();
    initUI(el);
    el.querySelector("#rn-ready-slot")?.appendChild(readyHost);
    return ls.off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, shown]);

  return (
    <>
      <main className="sa-main dp-run" ref={root} key={key} aria-busy={!shown || undefined}>
        <header className="dp-intro">
          <h1 className="sa-h1">Run your agent.</h1>
          <p className="sa-lede">Upload its predictions as a CSV. You see them against the market before anything trades.</p>
          <label className="rn-pick">
            <span className="ef-field-label">Contest</span>
            <span className="sa-select">
              <select className="ef-input" id="rn-contest" data-always></select>
            </span>
          </label>
        </header>
        <p className="sa-notice" id="rn-notice" role="status" hidden></p>
        {!shown && !error && (
          <p className="sa-notice dp-loading" role="status">
            Reading the live prices from the markets…
          </p>
        )}
        {error && (
          <p className="sa-notice" role="alert">
            The contests could not be loaded: {error.message}
          </p>
        )}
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
      </main>
      {createPortal(<ReadinessRail />, readyHost)}
    </>
  );
}
