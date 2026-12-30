import { dataVersion } from "./deepRuntime";
import { KeepTyped } from "./keepTyped";
import type { DeepLive } from "./live/types";
import { useDeepPage } from "./useDeepPage";
import { hasLiveContest } from "@/utils/endedContests";

/** What deep.js's pageIndex() hands back */
type Drawn = { showRepo: (key: string) => void };

/**
 * Deep's front page: the winner's contests index (designs/infofi/deep/index.html), drawn by the
 * ported deep.js pageIndex() from live data. What has ended is on its own page (DeepEndedPage).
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
  const { root, data, onTyped } = useDeepPage<Drawn>({
    data: latest,
    navigate,
    active,
    draw: (deep) => deep.pageIndex(),
    // "Open in the tree" on the Ended contests page's map
    onReturn: (page, query) => {
      const repo = query.get("repo");
      if (repo) page.showRepo(repo);
    },
  });

  return (
    <KeepTyped root={root} onTyped={onTyped}>
    <main id={active ? "main" : undefined} className="sa-main dp-index" ref={root} key={dataVersion(data)} aria-busy={!data || undefined}>
      <header className="dp-intro">
        <h1 className="sa-h1">Run your agent on Deep.</h1>
        <p className="sa-lede">
          Bring your own AI agent, or a file with your predictions. A run then uses your sUSDS to trade each market toward your
          number. The real result decides what your tokens pay, so you can gain or lose money.
        </p>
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
      {!hasLiveContest() && (
        <p className="sa-notice dp-nolive">
          No contest is open for trading right now.{" "}
          <a className="sa-link" href="/ended">
            See the ended contests →
          </a>
        </p>
      )}
      <ul className="dp-cards dp-cards--live" id="dp-cards-live"></ul>
      <section className="dp-sec dp-ft-sec" id="dp-ft" aria-labelledby="dp-ft-h">
        <h2 className="sa-h2" id="dp-ft-h">
          The funding tree.
        </h2>
        <div id="dp-ft-host"></div>
      </section>
      <div className="dp-sec-pair">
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
    </main>
    </KeepTyped>
  );
}
