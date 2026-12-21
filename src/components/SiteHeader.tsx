import { AppHeader, type NavItem } from "@seer-pm/ui-kit";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { TRADE_WITH, TradeWithAgent } from "@/components/TradeWithAgent";
import { PATHS, type View } from "@/utils/views";

const NAV: Array<{ label: string; view: View; current: View[] }> = [
  { label: "Contests", view: "contests", current: ["contests", "markets"] },
  { label: "Leaderboard", view: "leaderboard", current: ["leaderboard"] },
];

type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "onClick"> & { href: string; onClick?: () => void };

/**
 * The kit header's links, as in-app navigation: a plain click switches the view with pushState,
 * so the keep-alive panels survive; a modified click (new tab) is left to the browser.
 */
function AppLink({
  navigate,
  href,
  onClick,
  ...rest
}: AppLinkProps & { navigate: (path: string) => void }) {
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
  const Link = (props: AppLinkProps) => <AppLink {...props} navigate={navigate} />;
  const tradeWith = { contestId, current: view === "run" };
  // The coloured button is the menu sheet's first item too. The kit has one list for the bar and the
  // sheet, so the bar's copy is hidden (deep-app.css) and the button stands beside the wallet there.
  const navItems: NavItem[] = [
    { label: TRADE_WITH, href: PATHS.run, current: view === "run" },
    ...NAV.map((item) => ({ label: item.label, href: PATHS[item.view], current: item.current.includes(view) })),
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
    <AppHeader
      appId="deep"
      name="Deep"
      nav={navItems}
      Link={(props) =>
        props.href === PATHS.run ? <TradeWithAgent Link={Link} {...tradeWith} onClick={props.onClick} /> : <Link {...props} />
      }
      actions={
        <>
          {guideLink}
          {profileButton}
          <TradeWithAgent Link={Link} {...tradeWith} />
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
  );
}
