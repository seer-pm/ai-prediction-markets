import { AppHeader, type NavItem } from "@seer-pm/ui-kit";
import { createContext, useContext, type AnchorHTMLAttributes, type ReactNode } from "react";
import { runAgentPath } from "@/utils/agentContests";
import { isEndedContest } from "@/utils/endedContests";
import { PATHS, type View } from "@/utils/views";

const NAV: Array<{ label: string; view: keyof typeof PATHS; current: View[] }> = [
  { label: "Contests", view: "contests", current: ["contests", "markets", "item"] },
  { label: "Leaderboard", view: "leaderboard", current: ["leaderboard"] },
  { label: "Ended contests", view: "ended", current: ["ended"] },
];

const TRADE_WITH = "Use your agent";

/** What the header's links need. Through context, so that the links are the same components on every
    draw: one made inside SiteHeader would be a new one each time, and a press during a redraw is lost. */
const HeaderContext = createContext<{ view: View; contestId?: string | null; navigate: (path: string) => void } | null>(null);

type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "onClick"> & { href: string; onClick?: () => void };

/**
 * The kit header's links, as in-app navigation: a plain click switches the view with pushState,
 * so the keep-alive panels survive; a modified click (new tab) is left to the browser.
 */
function AppLink({ href, onClick, ...rest }: AppLinkProps) {
  const header = useContext(HeaderContext);
  return (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        onClick?.();
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        header?.navigate(href);
      }}
    />
  );
}

/** The bar's one coloured button: the Run page, on its agent side. The sparkle is ours, no AI maker's mark. */
function TradeWithAgent({ onClick }: { onClick?: () => void }) {
  const header = useContext(HeaderContext);
  return (
    <AppLink
      href={runAgentPath(header?.contestId)}
      className="dp-tw"
      aria-current={header?.view === "run" ? "page" : undefined}
      onClick={onClick}
    >
      {TRADE_WITH}
      <svg className="dp-tw-icon" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M6.5 2.5c.5 3.4 1.6 4.5 5 5-3.4.5-4.5 1.6-5 5-.5-3.4-1.6-4.5-5-5 3.4-.5 4.5-1.6 5-5Z" />
        <path d="M12.5 1c.25 1.7.8 2.25 2.5 2.5-1.7.25-2.25.8-2.5 2.5-.25-1.7-.8-2.25-2.5-2.5 1.7-.25 2.25-.8 2.5-2.5Z" />
      </svg>
    </AppLink>
  );
}

/** The kit draws every link of its own with this: the pages' links, and the coloured button in the menu sheet */
const HeaderLink = (props: AppLinkProps) =>
  props.href === PATHS.run ? <TradeWithAgent onClick={props.onClick} /> : <AppLink {...props} />;

interface Props {
  view: View;
  /** The contest on screen, on a contest page */
  contestId?: string | null;
  navigate: (path: string) => void;
  /** The wallet control in the bar, and the one in the phone's menu sheet */
  wallet: ReactNode;
  menuWallet: ReactNode;
  /** Opens the profile; absent while no wallet is connected */
  onProfile?: () => void;
}

/** Deep's top bar. Free of wallet code, so the first screen shows the same one. */
export function SiteHeader({ view, contestId, navigate, wallet, menuWallet, onProfile }: Props) {
  // The coloured button is in the menu sheet's list for the narrowest phones only, where the bar has no
  // room for it. The kit has one list for the bar and the sheet; deep-app.css shows one of the two.
  // The pages of a closed contest and its items belong to "Ended contests", not to "Contests"
  const past = (view === "markets" || view === "item") && isEndedContest(contestId);
  const here = (item: (typeof NAV)[number]) =>
    past ? item.view === "ended" : item.current.includes(view);
  const navItems: NavItem[] = [
    { label: TRADE_WITH, href: PATHS.run, current: view === "run" },
    ...NAV.map((item) => ({ label: item.label, href: PATHS[item.view], current: here(item) })),
  ];

  const profileButton = onProfile && (
    <button type="button" className="sa-seer" onClick={onProfile}>
      Profile
    </button>
  );
  const guideLink = (
    <a className="sa-seer" href={PATHS.guide} aria-current={view === "guide" ? "page" : undefined}>
      Guide
    </a>
  );

  return (
    <HeaderContext.Provider value={{ view, contestId, navigate }}>
      <AppHeader
        appId="deep"
        name="Deep"
        nav={navItems}
        Link={HeaderLink}
        actions={
          <>
            {guideLink}
            {profileButton}
            <TradeWithAgent />
          </>
        }
        wallet={wallet}
        menuWallet={menuWallet}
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
            {onProfile && (
              <li>
                <a
                  href="#profile"
                  onClick={(e) => {
                    e.preventDefault();
                    onProfile();
                  }}
                >
                  Profile
                </a>
              </li>
            )}
          </ul>
        }
      />
    </HeaderContext.Provider>
  );
}
