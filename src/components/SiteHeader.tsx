import { AppHeader, type LinkComponent, type NavItem } from "@seer-pm/ui-kit";
import type { ComponentProps, ReactNode } from "react";
import { PATHS, type View } from "@/utils/views";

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

interface Props {
  view: View;
  navigate: (path: string) => void;
  /** The wallet control in the bar, and the one in the phone's menu sheet */
  wallet: ReactNode;
  menuWallet: ReactNode;
  /** Opens the profile; absent while no wallet is connected */
  onProfile?: () => void;
}

/** Deep's top bar. Free of wallet code, so the first screen shows the same one. */
export function SiteHeader({ view, navigate, wallet, menuWallet, onProfile }: Props) {
  const navItems: NavItem[] = NAV.map((item) => ({
    label: item.label,
    href: PATHS[item.view],
    current: item.current.includes(view),
  }));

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
      Link={(props) => <AppLink {...props} navigate={navigate} />}
      actions={
        <>
          {guideLink}
          {profileButton}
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
