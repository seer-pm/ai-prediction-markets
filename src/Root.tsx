import { useEffect, useState, type ComponentType } from "react";
import { FirstScreen, RELOAD_LINK_ID } from "./FirstScreen";
import { preloadRoute } from "./components/lazyViews";
import { routeFromLocation } from "./components/siteRoute";
import { queryClient } from "./config/queryClient";
import { prefetchLeaderboards } from "./hooks/useLeaderboard";
import { useWalletRequestStore } from "./stores/walletRequestStore";

// Asked for before anything is drawn
const { view } = routeFromLocation();
// The app takes over with its view at hand, so it does not start on a "Loading…" of its own
const viewReady = preloadRoute(view);
const loadApp = import("./App.tsx").then(async (app) => {
  await viewReady;
  return app;
});
if (view === "leaderboard")
  prefetchLeaderboards(queryClient, new URLSearchParams(window.location.search).get("contest") ?? "global");

/** Something open or being typed on the first screen: the app waits rather than take it away */
const inUse = () =>
  !!document.querySelector('.ef-sheet[data-open="true"], .sa-menu[data-open="true"], [role="menu"]') ||
  !!document.activeElement?.matches("input, textarea, select");

/** The first screen at once, then the app in its place as soon as its code is here */
export function Root() {
  const [App, setApp] = useState<ComponentType | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    let gone = false;
    loadApp.then(
      (m) => {
        const take = () => {
          if (gone) return;
          if (inUse() && !useWalletRequestStore.getState().requested) timer = window.setTimeout(take, 250);
          else setApp(() => m.default);
        };
        take();
      },
      (e) => {
        console.error("The app could not be loaded:", e);
        useWalletRequestStore.getState().giveUp();
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (App) return <App />;
  return (
    <>
      {failed && (
        <p className="sa-notice dp-load-failed" role="alert">
          Trading could not be loaded.{" "}
          <a href="" id={RELOAD_LINK_ID}>
            Reload the page
          </a>
        </p>
      )}
      <FirstScreen />
    </>
  );
}
