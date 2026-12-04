import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useAppKitTheme } from "@reown/appkit/react";
import React, { startTransition, useCallback, useEffect, useRef, useState } from "react";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { useAccount, WagmiProvider } from "wagmi";
import { MenuIcon, MoonIcon, SeerMark, SunIcon } from "./components/brand/Brand";
import ErrorBoundary from "./components/ErrorBoundary";
import Footer from "./components/Footer";
import { LeaderboardPanel } from "./components/leaderboard/LeaderboardPanel";
import { ContestsIndex } from "./components/pages/ContestsIndex";
import { RunPage } from "./components/pages/RunPage";
import { ProfileDialog } from "./components/profile/ProfileDialog";
import { RecoverPositions } from "./components/RecoverPositions";
import { Round3Withdraw } from "./components/Round3Withdraw";
import { Tab } from "./components/Tab";
import { UnclaimedPayouts } from "./components/trade/UnclaimedPayouts";
import { TradeWalletMenu } from "./components/trade/TradeWalletMenu";
import { Button, Card, EmptyState, TooltipProvider } from "./components/ui";
import { BookIcon, ExternalIcon } from "./components/ui/icons";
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
import { cn } from "./utils/cn";
import { ORIGINALITY_ROUND_3_INCORRECT } from "./utils/originalityRounds";
import {
  contestIdFromPath,
  contestPath,
  PATHS,
  viewFromPath,
  type View,
} from "./utils/views";

const CONTAINER = "mx-auto w-full max-w-[1280px] px-4 sm:px-6";
const GUIDE_URL = "https://deep-pm.gitbook.io/seer-docs";
const SEER_APP_URL = "https://app.seer.pm";

type Route = { view: View; contestId: string | null };

const routeFromLocation = (): Route => ({
  view: viewFromPath(window.location.pathname),
  contestId: contestIdFromPath(window.location.pathname),
});

const NAV: Array<{ label: string; view: View; current: View[] }> = [
  { label: "Contests", view: "contests", current: ["contests", "markets"] },
  { label: "Leaderboard", view: "leaderboard", current: ["leaderboard"] },
  { label: "Run", view: "run", current: ["run"] },
];

function ThemeToggle() {
  const theme = useThemeStore((s) => s.theme);
  const toggle = useThemeStore((s) => s.toggle);
  const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className="inline-grid size-11 cursor-pointer place-items-center rounded-full text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
    >
      {theme === "dark" ? <SunIcon /> : <MoonIcon />}
    </button>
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
      if (window.location.pathname !== path) {
        if (options?.replace) window.history.replaceState(null, "", path);
        else window.history.pushState(null, "", path);
      }
      show({ view: viewFromPath(path), contestId: contestIdFromPath(path) });
    },
    [show],
  );

  const goTo = useCallback((next: View) => navigate(PATHS[next]), [navigate]);
  const openContest = useCallback(
    (contestId: string, options?: { replace?: boolean }) => navigate(contestPath(contestId), options),
    [navigate],
  );

  // Back/forward buttons.
  useEffect(() => {
    const onPopState = () => show(routeFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [show]);

  // The page scrolls in this element (see index.css), so a new page starts at its top here.
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [route.view, route.contestId]);

  // The wallet modal follows the app's theme.
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggle);
  const { setThemeMode } = useAppKitTheme();
  useEffect(() => {
    setThemeMode(theme);
  }, [theme, setThemeMode]);

  const navButton = (item: (typeof NAV)[number]) => {
    const current = item.current.includes(route.view);
    return (
      <button
        key={item.view}
        type="button"
        onClick={() => goTo(item.view)}
        aria-current={current ? "page" : undefined}
        className={cn(
          "nav-pill inline-flex h-10 cursor-pointer items-center rounded-full px-3 text-body font-medium transition-colors",
          current ? "bg-primary-bg text-ink" : "text-ink-3 hover:bg-sunken hover:text-ink",
        )}
      >
        {item.label}
      </button>
    );
  };

  return (
    // The app scrolls here rather than on the document — see the note in
    // index.css. `mt-auto` on the footer still pins it when content is short.
    <div
      ref={scroller}
      onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 4)}
      className="flex h-dvh flex-col overflow-y-auto bg-paper"
    >
      <div className="page-glow flex min-h-full flex-col">
        <header className={cn("app-top sticky top-0 z-30", scrolled && "is-scrolled")}>
          <div className={`${CONTAINER} flex h-16 items-center gap-6`}>
            {/* The lockup doubles as the way home. */}
            <button
              type="button"
              onClick={() => goTo("contests")}
              aria-label="Deep by Seer, home"
              className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-md text-ink"
            >
              <SeerMark size={24} />
              <span className="text-lede font-medium">Deep</span>
              <span className="-ml-1 hidden text-label text-ink-3 min-[400px]:inline">by Seer</span>
            </button>

            <nav aria-label="Deep" className="hidden items-center gap-1 lg:flex">
              {NAV.map(navButton)}
            </nav>

            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
              <a
                href={SEER_APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden h-10 items-center rounded-md px-3 text-body text-ink-3 transition-colors hover:bg-sunken hover:text-ink lg:inline-flex"
              >
                Seer app
              </a>
              <a
                href={GUIDE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden h-10 items-center gap-1.5 rounded-md px-3 text-body text-ink-3 transition-colors hover:bg-sunken hover:text-ink lg:inline-flex"
              >
                <BookIcon />
                Guide
              </a>

              {/* Only once there is an account to attach a profile to. It opens a dialog rather
                  than navigating, so it never takes the `aria-current` treatment. */}
              {isConnected && address && (
                <button
                  type="button"
                  onClick={() => setProfileOpen(true)}
                  className="hidden h-10 cursor-pointer items-center rounded-md px-3 text-body text-ink-3 transition-colors hover:bg-sunken hover:text-ink sm:inline-flex"
                >
                  Profile
                </button>
              )}

              {isConnected ? <TradeWalletMenu /> : <WalletConnect />}
              {/* On a phone the toggle moves into the menu, so the header fits 360px. */}
              <span className="hidden sm:contents">
                <ThemeToggle />
              </span>

              {/* Below the desktop breakpoint the nav, Guide, Seer app and Profile live here. */}
              <DropdownMenu.Root modal={false}>
                <DropdownMenu.Trigger
                  aria-label="Menu"
                  className="inline-grid size-11 cursor-pointer place-items-center rounded-full text-ink-3 transition-colors hover:bg-sunken hover:text-ink lg:hidden"
                >
                  <MenuIcon />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={6}
                    collisionPadding={12}
                    className="z-50 min-w-60 overflow-hidden rounded-lg bg-overlay p-1 shadow-pop"
                  >
                    {NAV.map((item) => (
                      <DropdownMenu.Item
                        key={item.view}
                        onSelect={() => goTo(item.view)}
                        className={cn(
                          "flex min-h-12 cursor-pointer items-center rounded-md px-3 text-lede outline-none data-[highlighted]:bg-sunken",
                          item.current.includes(route.view) ? "bg-primary-bg text-ink" : "text-ink-2",
                        )}
                      >
                        {item.label}
                      </DropdownMenu.Item>
                    ))}
                    <DropdownMenu.Separator className="my-1 h-px bg-rule" />
                    {isConnected && address && (
                      <DropdownMenu.Item
                        onSelect={() => setProfileOpen(true)}
                        className="flex min-h-11 cursor-pointer items-center rounded-md px-3 text-body text-ink-2 outline-none data-[highlighted]:bg-sunken"
                      >
                        Profile
                      </DropdownMenu.Item>
                    )}
                    <DropdownMenu.Item
                      onSelect={toggleTheme}
                      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 text-body text-ink-2 outline-none data-[highlighted]:bg-sunken sm:hidden"
                    >
                      {theme === "dark" ? <SunIcon width={16} height={16} /> : <MoonIcon width={16} height={16} />}
                      {theme === "dark" ? "Light theme" : "Dark theme"}
                    </DropdownMenu.Item>
                    {[
                      { label: "Guide", href: GUIDE_URL },
                      { label: "Seer app", href: SEER_APP_URL },
                    ].map((link) => (
                      <DropdownMenu.Item key={link.label} asChild>
                        <a
                          href={link.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex min-h-11 items-center gap-1.5 rounded-md px-3 text-body text-ink-2 outline-none data-[highlighted]:bg-sunken"
                        >
                          {link.label}
                          <ExternalIcon width={12} height={12} className="text-ink-4" />
                        </a>
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          </div>
        </header>

        <main className={`${CONTAINER} flex-1 pt-8 pb-16`}>
          <div className="space-y-8">
            {/* Settled payouts nobody has claimed. Renders nothing unless there are some, so it
                costs no space on the common path — but nothing else in the app looks across
                contests, so without it an archived contest's payout is never surfaced at all.
                The request it files is picked up by the workspace once it is on screen. */}
            <UnclaimedPayouts onOpenMarkets={() => goTo("markets")} />

            {/* Once shown, a view stays mounted and toggles with `display`, like the contest panels
                inside the workspace: unmounting would drop each contest's lazy-mount and local
                state, so a trip to the leaderboard would silently reset an in-progress trade. */}
            {mounted.has("contests") && (
              <div style={{ display: route.view === "contests" ? "block" : "none" }}>
                <ContestsIndex
                  onOpenContest={(id) => openContest(id)}
                  onOpenRun={() => goTo("run")}
                  onOpenLeaderboard={() => goTo("leaderboard")}
                />
              </div>
            )}

            {mounted.has("markets") && (
              <div style={{ display: route.view === "markets" ? "block" : "none" }}>
                <Tab
                  contestId={route.view === "markets" ? route.contestId : null}
                  onSelectContest={openContest}
                  onOpenIndex={() => goTo("contests")}
                />
              </div>
            )}

            {mounted.has("run") && (
              <div style={{ display: route.view === "run" ? "block" : "none" }}>
                <RunPage
                  onOpenContest={(id, options) => {
                    if (options?.upload) requestUpload(id);
                    openContest(id);
                  }}
                />
              </div>
            )}

            {/* The first Round 3 market set. No link in the app leads here — see `@/utils/views`. */}
            {mounted.has("round3-withdraw") && (
              <div style={{ display: route.view === "round3-withdraw" ? "block" : "none" }}>
                <Round3Withdraw
                  onOpenRound3={() => {
                    requestTab(ORIGINALITY_ROUND_3_INCORRECT.incorrect!.replacedBy);
                    goTo("markets");
                  }}
                />
              </div>
            )}

            {/* For holders of positions the old "Withdraw tokens" moved out. Unlinked too. */}
            {mounted.has("recover-positions") && (
              <div style={{ display: route.view === "recover-positions" ? "block" : "none" }}>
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
              </div>
            )}

            {mounted.has("leaderboard") && (
              <div
                style={{ display: route.view === "leaderboard" ? "block" : "none" }}
                className="space-y-8"
              >
                <div className="max-w-2xl">
                  <h1 className="text-display font-medium">Leaderboard.</h1>
                  <p className="mt-3 text-lede text-ink-3">
                    Every wallet that has traded Deep, ranked across all contests or one at a time.
                  </p>
                </div>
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
                  <LeaderboardPanel />
                </ErrorBoundary>
              </div>
            )}
          </div>
        </main>

        <Footer />
      </div>

      {address && (
        <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} account={address} />
      )}
    </div>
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
