import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { useAppKitTheme } from "@reown/appkit/react";
import React, { startTransition, useCallback, useEffect, useState, type ComponentProps } from "react";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useAccount, WagmiProvider } from "wagmi";
import { AppHeader, useAppDocument, type LinkComponent, type NavItem } from "@seer-pm/ui-kit";
import ErrorBoundary from "./components/ErrorBoundary";
import Footer from "./components/Footer";
import { LeaderboardPanel } from "./components/leaderboard/LeaderboardPanel";
import { DeepIndexPage } from "./infofi/DeepIndexPage";
import { DeepRunPage } from "./infofi/DeepRunPage";
import { GuidePage } from "./components/pages/GuidePage";
import { ProfileDialog } from "./components/profile/ProfileDialog";
import { RecoverPositions } from "./components/RecoverPositions";
import { Round3Withdraw } from "./components/Round3Withdraw";
import { Tab } from "./components/Tab";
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
import { sweepRetiredSessionKeys } from "./lib/on-chain/sessionKey";
import { useContestTabStore } from "./stores/contestTabStore";
import { useRunRequestStore } from "./stores/runRequestStore";
import { useThemeStore } from "./stores/themeStore";
import { ORIGINALITY_ROUND_3_INCORRECT } from "./utils/originalityRounds";
import {
  contestIdFromPath,
  contestPath,
  guideSlugFromPath,
  PATHS,
  viewFromPath,
  type View,
} from "./utils/views";

type Route = { view: View; contestId: string | null; guideSlug: string | null };

const routeFromPath = (pathname: string): Route => ({
  view: viewFromPath(pathname),
  contestId: contestIdFromPath(pathname),
  guideSlug: guideSlugFromPath(pathname),
});

const routeFromLocation = (): Route => routeFromPath(window.location.pathname);

const NAV: Array<{ label: string; view: View; current: View[] }> = [
  { label: "Contests", view: "contests", current: ["contests", "markets"] },
  { label: "Leaderboard", view: "leaderboard", current: ["leaderboard"] },
  { label: "Run", view: "run", current: ["run"] },
];

/**
 * The kit header's links, as in-app navigation: a plain click switches the view with pushState,
 * so the keep-alive panels survive; a modified click (new tab) is left to the browser.
 */
function AppLink({
  navigate,
  href,
  onClick,
  ...rest
}: ComponentProps<LinkComponent> & { navigate: (path: string) => void }) {
  return (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        onClick?.();
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(href);
      }}
    />
  );
}

const AppContent: React.FC = () => {
  const { address, isConnected } = useAccount();
  const [profileOpen, setProfileOpen] = useState(false);
  const requestTab = useContestTabStore((state) => state.requestTab);
  const requestUpload = useRunRequestStore((state) => state.requestUpload);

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

  const goTo = useCallback((next: View) => navigate(PATHS[next]), [navigate]);
  const openContest = useCallback(
    (contestId: string, options?: { replace?: boolean }) => navigate(contestPath(contestId), options),
    [navigate],
  );

  // In-app links (the winner's pages are plain <a href="/...">): a plain click switches the view.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target || a.hasAttribute("download") || a.origin !== window.location.origin) return;
      if (!/^\/(contests|run|leaderboard|guide|recover-positions|round3-withdraw)?(\/|$|\?)/.test(a.pathname + a.search)) return;
      // A jump within the page (a guide's own #section links): the browser scrolls to it
      if (a.hash && a.pathname === window.location.pathname && a.search === window.location.search) return;
      e.preventDefault();
      const url = a.pathname + a.search + a.hash;
      if (window.location.pathname + window.location.search + window.location.hash !== url) window.history.pushState(null, "", url);
      show(routeFromPath(a.pathname));
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [show]);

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
      run: "Run your agent · Deep by Seer",
      leaderboard: "Leaderboard · Deep by Seer",
      "round3-withdraw": "Round 3, first market set · Deep by Seer",
      "recover-positions": "Recover positions · Deep by Seer",
    };
    const title = TITLES[route.view];
    if (title) document.title = title;
  }, [route.view]);
  // A new page starts at its top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route.view, route.contestId, route.guideSlug]);

  // The wallet modal follows the app's theme.
  const theme = useThemeStore((s) => s.theme);
  const { setThemeMode } = useAppKitTheme();
  useEffect(() => {
    setThemeMode(theme);
  }, [theme, setThemeMode]);

  const navItems: NavItem[] = NAV.map((item) => ({
    label: item.label,
    href: PATHS[item.view],
    current: item.current.includes(route.view),
  }));

  const profileButton = isConnected && address && (
    <button type="button" className="sa-seer" onClick={() => setProfileOpen(true)}>
      Profile
    </button>
  );
  const guideLink = (
    <a className="sa-seer" href={PATHS.guide} aria-current={route.view === "guide" ? "page" : undefined}>
      Guide
    </a>
  );

  return (
    <>
      <AppHeader
        appId="deep"
        name="Deep"
        nav={navItems}
        Link={(props) => <AppLink {...props} navigate={navigate} />}
        actions={
          <>
            {guideLink}
            {profileButton}
          </>
        }
        wallet={isConnected ? <TradeWalletMenu /> : <WalletConnect />}
        menuWallet={isConnected ? <TradeWalletMenu /> : <WalletConnect block />}
        menuExtra={
          <ul className="sa-menu-apps">
            <li>
              {/* The kit gives menuExtra no way to close its sheet; its nav links close it, this one
                  presses the sheet's own close button once the click has switched the view. */}
              <a
                href={PATHS.guide}
                onClick={(e) => {
                  const close = e.currentTarget
                    .closest(".sa-menu")
                    ?.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]');
                  window.setTimeout(() => close?.click(), 0);
                }}
              >
                Guide
              </a>
            </li>
            {isConnected && address && (
              <li>
                <a
                  href="#profile"
                  onClick={(e) => {
                    e.preventDefault();
                    setProfileOpen(true);
                  }}
                >
                  Profile
                </a>
              </li>
            )}
          </ul>
        }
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
                <DeepIndexPage navigate={navigate} />
              </div>
            )}

            {mounted.has("markets") && (
              <div style={{ display: route.view === "markets" ? "block" : "none" }}>
                <Tab
                  contestId={route.view === "markets" ? route.contestId : null}
                  onSelectContest={openContest}
                  navigate={navigate}
                  active={route.view === "markets"}
                />
              </div>
            )}

            {mounted.has("run") && (
              <div style={{ display: route.view === "run" ? "block" : "none" }}>
                <DeepRunPage
                  active={route.view === "run"}
                  navigate={navigate}
                  onOpenContest={(id, options) => {
                    if (options?.upload) requestUpload(id);
                    openContest(id);
                  }}
                />
              </div>
            )}

            {/* The first Round 3 market set. No link in the app leads here — see `@/utils/views`. */}
            {mounted.has("round3-withdraw") && (
              <main className="sa-main dp-page" style={{ display: route.view === "round3-withdraw" ? "block" : "none" }}>
                <header className="dp-intro">
                  <h1 className="sa-h1">Round 3, first market set</h1>
                  <p className="sa-lede">Withdraw what you hold in the set that was replaced.</p>
                </header>
                <Round3Withdraw
                  onOpenRound3={() => {
                    requestTab(ORIGINALITY_ROUND_3_INCORRECT.incorrect!.replacedBy);
                    goTo("markets");
                  }}
                />
              </main>
            )}

            {/* For holders of positions the old "Withdraw tokens" moved out. Unlinked too. */}
            {mounted.has("recover-positions") && (
              <main className="sa-main dp-page" style={{ display: route.view === "recover-positions" ? "block" : "none" }}>
                <header className="dp-intro">
                  <h1 className="sa-h1">Recover positions</h1>
                  <p className="sa-lede">Move outcome tokens back into your trade wallet, where Sell all and Redeem can use them.</p>
                </header>
                <ErrorBoundary
                  fallback={(error) => (
                    <Card>
                      <EmptyState
                        title="This page could not be displayed"
                        description={error.message}
                        actions={
                          <Button onClick={() => window.location.reload()}>Reload the page</Button>
                        }
                      />
                    </Card>
                  )}
                >
                  <RecoverPositions onOpenMarkets={() => goTo("markets")} />
                </ErrorBoundary>
              </main>
            )}

            {mounted.has("guide") && (
              <div style={{ display: route.view === "guide" ? "block" : "none" }}>
                <GuidePage slug={route.guideSlug} active={route.view === "guide"} />
              </div>
            )}

            {mounted.has("leaderboard") && (
              <div style={{ display: route.view === "leaderboard" ? "block" : "none" }}>
                <ErrorBoundary
                  fallback={(error) => (
                    <Card>
                      <EmptyState
                        title="The leaderboard could not be displayed"
                        description={error.message}
                        actions={
                          <Button onClick={() => window.location.reload()}>Reload the page</Button>
                        }
                      />
                    </Card>
                  )}
                >
                  <LeaderboardPanel active={route.view === "leaderboard"} />
                </ErrorBoundary>
              </div>
            )}
        </>

        <Footer />

      {address && (
        <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} account={address} />
      )}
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
        </TooltipProvider>
      </PersistQueryClientProvider>
    </WagmiProvider>
  );
}

export default App;
