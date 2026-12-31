import { LoadingNote } from "@/components/LoadingNote";
import { Spin } from "@/components/ui/StateBox";
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { pillButtonClass, useAppDocument } from "@seer-pm/ui-kit";
import Footer from "@/components/Footer";
import { SiteHeader } from "@/components/SiteHeader";
import { routeFromLocation, routeFromPath, useInAppLinks, type Route } from "@/components/siteRoute";
import { queryClient } from "@/config/queryClient";
import { DeepIndexPage } from "@/infofi/DeepIndexPage";
import { applyFigures, buildDeepLive } from "@/infofi/live/build";
import { deepCoreQuery, figuresKey } from "@/infofi/live/deepCore";
import { chartMarketIds } from "@/infofi/live/chartMarkets";
import type { ChartFigure } from "@/infofi/live/sources";
import { useWalletRequestStore } from "@/stores/walletRequestStore";

/** The "Reload the page" link of the notice shown when the app could not be loaded */
export const RELOAD_LINK_ID = "dp-reload";

/**
 * What a visitor sees while the app itself is still loading: the top bar and, on the front page,
 * the contests, drawn from the prepared answer by the same component the app uses.
 *
 * The app is close to a megabyte, most of it the wallet's, and nothing used to appear until all of
 * it had arrived (over 6 seconds on a phone). Nothing imported here may bring any of that along
 * (firstScreen.test.ts checks). `src/main.tsx` swaps the app in when it is ready.
 */
export function FirstScreen() {
  return (
    <QueryClientProvider client={queryClient}>
      <Screen />
    </QueryClientProvider>
  );
}

function Screen() {
  useAppDocument("deep");
  const [route, setRoute] = useState<Route>(routeFromLocation);
  const show = useCallback((next: Route) => {
    setRoute(next);
    window.scrollTo({ top: 0 });
  }, []);
  const navigate = useCallback(
    (path: string) => {
      window.history.pushState(null, "", path);
      show(routeFromPath(path.split(/[?#]/)[0]));
    },
    [show],
  );
  useInAppLinks(show);
  useEffect(() => {
    const onPopState = () => show(routeFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [show]);

  return (
    <>
      <SiteHeader view={route.view} contestId={route.contestId} navigate={navigate} wallet={<ConnectWallet />} menuWallet={<ConnectWallet block />} />
      {route.view === "contests" || route.view === "ended" ? (
        <>
          {/* Empty, as the app has it: where a connected wallet's unclaimed payouts go */}
          <div className="dp-unclaimed" />
          <Contests key={route.view} navigate={navigate} ended={route.view === "ended"} />
          <Footer />
        </>
      ) : (
        <main id="main" className="sa-main dp-contest" aria-busy>
          <LoadingNote>{route.view === "markets" || route.view === "run"
              ? "Reading the live prices from the markets…"
              : "Opening the page…"}</LoadingNote>
        </main>
      )}
    </>
  );
}

// Fetched only for a visit to /ended: the front page does without it
const DeepEndedPage = lazy(() => import("@/infofi/DeepEndedPage").then((m) => ({ default: m.DeepEndedPage })));

function Contests({ navigate, ended }: { navigate: (path: string) => void; ended: boolean }) {
  const { data: core } = useQuery(deepCoreQuery);
  const data = useMemo(() => {
    if (!core) return null;
    const { raw, prepared, susdsUsd } = core;
    const figures = queryClient.getQueryData<Record<string, ChartFigure>>(figuresKey(chartMarketIds(raw)));
    // Without the prepared answer the app still has the figures to read
    const pending = !prepared || susdsUsd === null;
    return applyFigures(buildDeepLive(raw), raw, figures, susdsUsd ?? undefined, pending);
  }, [core]);
  // A failed read is left to the app, which is about to make it again and says so if it fails
  if (!ended) return <DeepIndexPage data={data} error={null} navigate={navigate} />;
  // Its own file, which src/Root.tsx has asked for already on a visit that starts here
  return (
    <Suspense
      fallback={
        <main className="sa-main dp-index" aria-busy>
          <LoadingNote>Opening the page…</LoadingNote>
        </main>
      }
    >
      <DeepEndedPage data={data} error={null} navigate={navigate} />
    </Suspense>
  );
}

/** The app's "Connect wallet" (components/WalletConnect), remembered until the wallet code is here */
function ConnectWallet({ block = false }: { block?: boolean }) {
  const { requested, unavailable, request } = useWalletRequestStore();
  // Nothing is coming to connect with: take the press to the notice that says so (src/Root.tsx)
  const press = () => {
    if (!unavailable) return request();
    const link = document.getElementById(RELOAD_LINK_ID);
    link?.scrollIntoView({ block: "center" });
    link?.focus();
  };
  return (
    <button
      type="button"
      className={block ? "ef-btn ef-btn--neutral ef-btn--pill ef-btn--block" : pillButtonClass}
      aria-busy={requested || undefined}
      onClick={press}
    >
      {requested ? (
        <>
          <Spin />
          Connecting
        </>
      ) : (
        "Connect wallet"
      )}
    </button>
  );
}
