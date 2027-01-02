import { LoadingNote } from "./components/LoadingNote";
import { SentBefore } from "./components/SentBefore";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { useAppKitTheme } from "@reown/appkit/react";
import React, { startTransition, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useAccount, WagmiProvider } from "wagmi";
import { useAppDocument } from "@seer-pm/ui-kit";
import ErrorBoundary from "./components/ErrorBoundary";
import Footer from "./components/Footer";
import {
  DeepEndedPage,
  DeepRunPage,
  GuidePage,
  ItemPage,
  LeaderboardPanel,
  loadRestWhenIdle,
  RecoverPositions,
  Round3Withdraw,
  Tab,
} from "./components/lazyViews";
import { ProfileHost } from "./components/profile/ProfileHost";
import { SiteHeader } from "./components/SiteHeader";
import { routeFromLocation, routeFromPath, useInAppLinks, type Route } from "./components/siteRoute";
import { DeepIndexPage } from "./infofi/DeepIndexPage";
import { useDeepEnvData } from "./infofi/useDeepEnv";
import { UnclaimedPayouts } from "./components/trade/UnclaimedPayouts";
import { TradeWalletMenu } from "./components/trade/TradeWalletMenu";
import { Button, Card, EmptyState, TooltipProvider } from "./components/ui";
import { WalletConnect } from "./components/WalletConnect";
import {
  queryPersister,
  PERSIST_BUSTER,
  queryClient,
  shouldDehydrateQuery,
} from "./config/queryClient";
import { config } from "./config/wagmi";
import { useHoldPressesAfterSwitch } from "./hooks/useHoldPressesAfterSwitch";
import { sweepRetiredSessionKeys } from "./lib/on-chain/sessionKey";
import { useContestTabStore } from "./stores/contestTabStore";
import { useRunRequestStore } from "./stores/runRequestStore";
import { useThemeStore } from "./stores/themeStore";
import { useWalletAccount } from "./stores/walletHoldStore";
import { useDropRequestOnceConnected } from "./stores/walletRequestStore";
import { ORIGINALITY_ROUND_3_INCORRECT } from "./utils/originalityRounds";
import { contestPath, PATHS, type View, namesAPlace } from "./utils/views";

/** The front page, from the app's data: the first screen's, then the live contests' newer prices */
function ContestsPage({ navigate, active }: { navigate: (path: string) => void; active: boolean }) {
  const { data, error } = useDeepEnvData();
  return <DeepIndexPage data={data} error={error} navigate={navigate} active={active} />;
}

/** The Ended contests page, from the same data as the front page */
function EndedPage({ navigate, active }: { navigate: (path: string) => void; active: boolean }) {
  const { data, error } = useDeepEnvData();
  return <DeepEndedPage data={data} error={error} navigate={navigate} active={active} />;
}

/** A view whose file is on its way, and what to do if it cannot be had (see lazyViews.ts) */
function View({ children, title }: { children: ReactNode; title: string }) {
  return (
    <ErrorBoundary
      fallback={(error) => (
        <Card>
          <EmptyState
            title={title}
            description={error.message}
            actions={<Button onClick={() => window.location.reload()}>Reload the page</Button>}
          />
        </Card>
      )}
    >
      <Suspense
        fallback={
          <main className="sa-main dp-contest" aria-busy>
            <LoadingNote>Opening the page…</LoadingNote>
          </main>
        }
      >
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}

const AppContent: React.FC = () => {
  const { address, isConnected } = useAccount();
  // An open wallet dialog stays, also when the wallet drops out: it says so, and can connect again
  const account = useWalletAccount();
  const hasWallet = isConnected || (!address && !!account);
  const [profileOpen, setProfileOpen] = useState(false);
  useDropRequestOnceConnected(isConnected);
  useHoldPressesAfterSwitch();
  const requestTab = useContestTabStore((state) => state.requestTab);
  const requestRun = useRunRequestStore((state) => state.requestRun);

  const [route, setRoute] = useState<Route>(routeFromLocation);
  /**
   * Which views have ever been shown. A view is mounted only once it has been *visible*, then
   * kept alive hidden.
   *
   * Mounting a hidden view is not harmless here: `MarketChart` measures `container.clientWidth`
   * on mount, and inside a `display: none` subtree that is 0, so every chart and table would
   * come up empty and never recover. Landing directly on `/leaderboard` used to do exactly that
   * to the whole markets page. Route and mount set therefore always change together.
   */
  const [mounted, setMounted] = useState<Set<View>>(() => new Set([routeFromLocation().view]));

  const show = useCallback((next: Route) => {
    // A transition, so mounting a heavy contest panel does not block the click that asked for it.
    startTransition(() => {
      setRoute(next);
      setMounted((prev) => (prev.has(next.view) ? prev : new Set([...prev, next.view])));
    });
  }, []);

  /**
   * Buttons, not `<a href>`s. An anchor navigates for real whenever the click is not
   * intercepted, which turns an in-app view switch into a full page load; `pushState` keeps the
   * URL linkable without ever handing the click back to the browser.
   */
  const navigate = useCallback(
    (path: string, options?: { replace?: boolean }) => {
      if (window.location.pathname + window.location.search !== path) {
        if (options?.replace) window.history.replaceState(null, "", path);
        else window.history.pushState(null, "", path);
      }
      show(routeFromPath(path.split(/[?#]/)[0]));
    },
    [show],
  );

  const goTo = useCallback((next: keyof typeof PATHS) => navigate(PATHS[next]), [navigate]);
  const openContest = useCallback(
    (contestId: string, options?: { replace?: boolean }) => navigate(contestPath(contestId), options),
    [navigate],
  );

  useInAppLinks(show);

  // Back/forward buttons.
  useEffect(() => {
    const onPopState = () => show(routeFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [show]);

  useAppDocument("deep");
  // The tab title, as the winner's pages set it; a contest page sets its own
  useEffect(() => {
    const TITLES: Partial<Record<View, string>> = {
      contests: "Deep by Seer",
      run: "Trade with your AI agent · Deep by Seer",
      leaderboard: "Leaderboard · Deep by Seer",
      ended: "Ended contests · Deep by Seer",
      "round3-withdraw": "Round 3, first market set · Deep by Seer",
      "recover-positions": "Recover positions · Deep by Seer",
    };
    const title = TITLES[route.view];
    if (title) document.title = title;
  }, [route.view]);
  // A new page starts at its top; the one the first screen was already showing stays where it is.
  const firstPage = useRef(true);
  useEffect(() => {
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    if (!namesAPlace(window.location)) window.scrollTo({ top: 0 });
  }, [route.view, route.contestId, route.itemSlug, route.guideSlug]);

  // The wallet modal follows the app's theme.
  const theme = useThemeStore((s) => s.theme);
  const { setThemeMode } = useAppKitTheme();
  useEffect(() => {
    setThemeMode(theme);
  }, [theme, setThemeMode]);

  return (
    <>
      <SiteHeader
        view={route.view}
        contestId={route.contestId}
        navigate={navigate}
        wallet={hasWallet ? <TradeWalletMenu /> : <WalletConnect />}
        menuWallet={hasWallet ? <TradeWalletMenu /> : <WalletConnect block />}
        onProfile={hasWallet && account ? () => setProfileOpen(true) : undefined}
      />
        <>
            {/* Settled payouts nobody has claimed. Renders nothing unless there are some, so it
                costs no space on the common path — but nothing else in the app looks across
                contests, so without it an archived contest's payout is never surfaced at all.
                The request it files is picked up by the workspace once it is on screen. */}
            <div className="dp-unclaimed">
              <UnclaimedPayouts onOpenMarkets={() => goTo("markets")} />
            </div>

            {/* Once shown, a view stays mounted and toggles with `display`, like the contest panels
                inside the workspace: unmounting would drop each contest's lazy-mount and local
                state, so a trip to the leaderboard would silently reset an in-progress trade. */}
            {mounted.has("contests") && (
              <div style={{ display: route.view === "contests" ? "block" : "none" }}>
                <ContestsPage navigate={navigate} active={route.view === "contests"} />
              </div>
            )}

            {mounted.has("ended") && (
              <div style={{ display: route.view === "ended" ? "block" : "none" }}>
                <View title="This page could not be displayed">
                  <EndedPage navigate={navigate} active={route.view === "ended"} />
                </View>
              </div>
            )}

            {mounted.has("markets") && (
              <div style={{ display: route.view === "markets" ? "block" : "none" }}>
                <View title="This contest could not be displayed">
                  <Tab
                    contestId={route.view === "markets" ? route.contestId : null}
                    onSelectContest={openContest}
                    navigate={navigate}
                    active={route.view === "markets"}
                  />
                </View>
              </div>
            )}

            {mounted.has("item") && (
              <div style={{ display: route.view === "item" ? "block" : "none" }}>
                <View title="This page could not be displayed">
                  <ItemPage
                    contestId={route.contestId}
                    slug={route.itemSlug}
                    active={route.view === "item"}
                    navigate={navigate}
                  />
                </View>
              </div>
            )}

            {mounted.has("run") && (
              <div style={{ display: route.view === "run" ? "block" : "none" }}>
                <View title="This page could not be displayed">
                  <DeepRunPage
                    active={route.view === "run"}
                    navigate={navigate}
                    onOpenContest={(id, options) => {
                      if (options?.run) requestRun(id, options.file);
                      openContest(id);
                    }}
                  />
                </View>
              </div>
            )}

            {/* The first Round 3 market set. No link in the app leads here — see `@/utils/views`. */}
            {mounted.has("round3-withdraw") && (
              <main className="sa-main dp-page" style={{ display: route.view === "round3-withdraw" ? "block" : "none" }}>
                <header className="dp-intro">
                  <h1 className="sa-h1">Round 3, first market set</h1>
                  <p className="sa-lede">Withdraw what you hold in the set that was replaced.</p>
                </header>
                <View title="This page could not be displayed">
                  <Round3Withdraw
                    onOpenRound3={() => {
                      requestTab(ORIGINALITY_ROUND_3_INCORRECT.incorrect!.replacedBy);
                      goTo("markets");
                    }}
                  />
                </View>
              </main>
            )}

            {/* For holders of positions the old "Withdraw tokens" moved out. Unlinked too. */}
            {mounted.has("recover-positions") && (
              <main className="sa-main dp-page" style={{ display: route.view === "recover-positions" ? "block" : "none" }}>
                <header className="dp-intro">
                  <h1 className="sa-h1">Recover positions</h1>
                  <p className="sa-lede">Move outcome tokens back into your trade wallet, where Sell all and Redeem can use them.</p>
                </header>
                <View title="This page could not be displayed">
                  <RecoverPositions onOpenMarkets={() => goTo("markets")} />
                </View>
              </main>
            )}

            {mounted.has("guide") && (
              <div style={{ display: route.view === "guide" ? "block" : "none" }}>
                <View title="The guide could not be displayed">
                  <GuidePage slug={route.guideSlug} active={route.view === "guide"} />
                </View>
              </div>
            )}

            {mounted.has("leaderboard") && (
              <div style={{ display: route.view === "leaderboard" ? "block" : "none" }}>
                <View title="The leaderboard could not be displayed">
                  <LeaderboardPanel active={route.view === "leaderboard"} />
                </View>
              </div>
            )}
        </>

        <Footer />

      {account && <ProfileHost open={profileOpen} onOpenChange={setProfileOpen} account={account} />}
    </>
  );
};

function App() {
  // Keys are rotated when a new permission is granted (`authorizeSessionKey`); a rotated key's
  // gas is swept back here as well as right after the rotation, in case that sweep failed. The
  // current key is left alone — the next run spends what it holds before topping it up.
  useEffect(() => {
    void sweepRetiredSessionKeys();
  }, []);
  useEffect(() => loadRestWhenIdle(), []);

  return (
    <WagmiProvider config={config}>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: queryPersister,
          buster: PERSIST_BUSTER,
          dehydrateOptions: { shouldDehydrateQuery },
        }}
      >
        <TooltipProvider>
          <ToastContainer />
          <AppContent />
          <SentBefore />
        </TooltipProvider>
      </PersistQueryClientProvider>
    </WagmiProvider>
  );
}

export default App;
