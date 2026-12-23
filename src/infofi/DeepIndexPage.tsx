import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { firstRunContest } from "@/utils/agentContests";
import { closeSheetIn, dataVersion, initUI, keepHeights, listeners, makeDeep } from "./deepRuntime";
import { KeepTyped, restoreTyped, type Typed } from "./keepTyped";
import type { DeepLive } from "./live/types";

/**
 * Deep's front page: the winner's contests index (designs/infofi/deep/index.html), its markup as
 * written there, drawn by the ported deep.js pageIndex() from live data.
 *
 * It is given its data so that the first screen can show it before the wallet code has loaded
 * (src/FirstScreen.tsx). Drawn before the browser paints, so the app taking over from the first
 * screen does not blink.
 */
export function DeepIndexPage({
  data: latest,
  error,
  navigate,
  active = true,
}: {
  data: DeepLive | null;
  error: Error | null;
  navigate: (path: string) => void;
  /** Whether the page is on screen; the app keeps it mounted behind the others */
  active?: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  // What was typed in a search box, across a redraw (keepTyped.ts)
  const typed = useRef<Typed[]>([]);
  const onTyped = useCallback((now: Typed[]) => {
    const boxes = new Set(now.map((t) => t.box));
    typed.current = [...now, ...typed.current.filter((t) => !boxes.has(t.box))];
  }, []);

  // Only while the page is visible, like the contest pages: deep.js sizes the funding tree by its
  // measured width, which is 0 in a hidden view. What lands meanwhile is drawn on the way back.
  const [data, setData] = useState(active ? latest : null);
  if (active && latest && latest !== data) setData(latest);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !data) return;
    const ls = listeners();
    const release = keepHeights(el);
    makeDeep(el, "contests", data, undefined, { navigate, listen: ls.listen, firstContest: firstRunContest() }).pageIndex();
    initUI(el);
    const stopRestoring = restoreTyped(el, typed);
    return () => {
      stopRestoring();
      ls.off();
      release();
      // The redraw throws this markup away: a sheet open in it would leave only its scrim
      closeSheetIn(el);
    };
    // Redrawn when the data changes: the pool figures land shortly after the prices
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  return (
    <KeepTyped root={root} onTyped={onTyped}>
    <main id="main" className="sa-main dp-index" ref={root} key={dataVersion(data)} aria-busy={!data || undefined}>
      <header className="dp-intro dp-intro--run">
        <div className="dp-intro-text">
          <h1 className="sa-h1">Run your agent on Deep.</h1>
          <p className="sa-lede">
            Bring your own AI agent, or a file with your predictions. A run then uses your sUSDS to trade each market toward your
            number. The real result decides what your tokens pay, so you can gain or lose money.
          </p>
        </div>
        <div className="dp-ctas">
          <a className="ef-btn ef-btn--primary ef-btn--pill" href="/run" id="dp-ix-run">
            Trade with your AI agent →
          </a>
          <a className="ef-btn ef-btn--neutral ef-btn--pill" href="/run" id="dp-ix-csv">
            Download CSV template
          </a>
        </div>
      </header>
      {!data && !error && (
          <p className="sa-notice dp-loading" role="status">
            Reading the live prices from the markets…
          </p>
        )}
        {error && (
        <p className="sa-notice" role="alert">
          The contests could not be loaded. Check your connection and reload the page.
        </p>
      )}
      <ul className="dp-cards dp-cards--live" id="dp-cards-live"></ul>
      <section className="dp-sec dp-ft-sec" id="dp-ft" aria-labelledby="dp-ft-h">
        <h2 className="sa-h2" id="dp-ft-h">
          The funding tree.
        </h2>
        <div id="dp-ft-host"></div>
      </section>
      <section className="dp-sec dp-map" id="dp-map" aria-labelledby="dp-map-h">
        <h2 className="sa-h2" id="dp-map-h">
          Who gets the funding.
        </h2>
        <p className="dp-sec-line" id="dp-map-line"></p>
        <div className="dp-map-host" id="dp-map-host"></div>
        <p className="dp-sec-more">
          <a className="sa-link" href="/contests/round2-l1">
            Round 2 · L1 results →
          </a>
        </p>
      </section>
      <section className="dp-sec dp-ended" id="dp-ix-contests" aria-labelledby="dp-ix-h">
        <h2 className="dp-sec-h3" id="dp-ix-h">
          Ended contests
        </h2>
        <ul className="dp-cards" id="dp-cards"></ul>
        <p className="dp-index-foot">
          <span id="dp-lb-line"></span> <span id="dp-snap"></span>
        </p>
      </section>
      <div className="dp-sec-pair">
        <section className="dp-sec" id="dp-cal" aria-labelledby="dp-cal-sec-h">
          <h2 className="sa-h2" id="dp-cal-sec-h">
            How well the market did.
          </h2>
          <p className="dp-sec-line" id="dp-cal-line"></p>
          <div className="dp-cal-host" id="dp-cal-host"></div>
          <p className="dp-sec-more">
            <a className="sa-link" href="/contests/octant">
              Octant contest →
            </a>
          </p>
        </section>
        <div className="dp-sec-col">
          <section className="dp-sec" id="dp-lb" aria-labelledby="dp-lb-h">
            <h2 className="sa-h2" id="dp-lb-h">
              Wallets, ranked by profit.
            </h2>
            <p className="dp-sec-line" id="dp-lb-when"></p>
            <ol className="dp-lbb" id="dp-lb-list"></ol>
            <p className="dp-sec-more">
              <a className="sa-link" href="/leaderboard">
                Full leaderboard →
              </a>
            </p>
          </section>
          <section className="dp-sec" id="dp-run" aria-labelledby="dp-run-h">
            <h2 className="sa-h2" id="dp-run-h">
              What your agent uploads.
            </h2>
            <div className="dp-csv" id="dp-csv-play"></div>
            <p className="dp-sec-more">
              <a className="sa-link" href="/run?with=csv" id="dp-run-more">
                Upload a file →
              </a>
            </p>
          </section>
        </div>
      </div>
      <div className="ef-sheet t-panel-slide" id="dp-dv-sheet" aria-labelledby="dp-dv-sheet-h" hidden data-open="false">
        <span className="ef-sheet-grab" aria-hidden="true"></span>
        <div className="ef-sheet-head">
          <h2 className="ef-sheet-title" id="dp-dv-sheet-h">
            Details
          </h2>
          <button type="button" className="ef-btn ef-btn--icon ef-btn--ghost ef-btn--sm" data-sheet-close aria-label="Close">
            <svg className="ef-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div data-dv-body></div>
      </div>
    </main>
    </KeepTyped>
  );
}
