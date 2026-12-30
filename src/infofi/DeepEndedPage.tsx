import { dataVersion } from "./deepRuntime";
import { KeepTyped } from "./keepTyped";
import type { DeepLive } from "./live/types";
import { useDeepPage } from "./useDeepPage";

/** What deep.js's pageEnded() hands back */
type Drawn = { showMap: () => void };

/**
 * The Ended contests page (`/ended`): the cards of every contest that has closed, who got the funding
 * and how well the market did. Drawn by deep.js pageEnded(), from the same data as the start page.
 * A contest marked finished (utils/contests.ts) moves here by itself.
 */
export function DeepEndedPage({
  data: latest,
  error,
  navigate,
  active = true,
}: {
  data: DeepLive | null;
  error: Error | null;
  navigate: (path: string) => void;
  active?: boolean;
}) {
  const { root, data, onTyped } = useDeepPage<Drawn>({
    data: latest,
    navigate,
    active,
    draw: (deep) => deep.pageEnded(),
    onReturn: (page, query) => {
      if (query.get("view") === "map") page.showMap();
    },
  });

  return (
    <KeepTyped root={root} onTyped={onTyped}>
      <main id={active ? "main" : undefined} className="sa-main dp-index" ref={root} key={dataVersion(data)} aria-busy={!data || undefined}>
        <header className="dp-intro">
          <h1 className="sa-h1">Ended contests.</h1>
          <p className="sa-lede">These are closed for trading. Open one to see how the market priced it, or to redeem what you hold.</p>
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
        <section className="dp-sec dp-ended dp-ended--own" id="dp-ix-contests" aria-label="Contests">
          <ul className="dp-cards" id="dp-cards"></ul>
          <p className="dp-index-foot">
            <span id="dp-snap"></span>
          </p>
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
