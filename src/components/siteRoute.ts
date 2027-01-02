import { useEffect } from "react";
import { contestIdFromPath, guideSlugFromPath, itemSlugFromPath, movedPath, viewFromPath, type View } from "@/utils/views";

/** Where the URL points. Shared by the app and the first screen, which is up before it. */
export type Route = { view: View; contestId: string | null; itemSlug: string | null; guideSlug: string | null };

export const routeFromPath = (pathname: string): Route => ({
  view: viewFromPath(pathname),
  contestId: contestIdFromPath(pathname),
  itemSlug: itemSlugFromPath(pathname),
  guideSlug: guideSlugFromPath(pathname),
});

export const routeFromLocation = (): Route => {
  const to = movedPath(window.location);
  if (to) window.history.replaceState(null, "", to);
  return routeFromPath(window.location.pathname);
};

/** In-app links (the winner's pages are plain <a href="/...">): a plain click switches the view. */
export function useInAppLinks(show: (route: Route) => void) {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target || a.hasAttribute("download") || a.origin !== window.location.origin) return;
      if (!/^\/(contests|ended|run|leaderboard|guide|recover-positions|round3-withdraw)?(\/|$|\?)/.test(a.pathname + a.search)) return;
      // A jump within the page (a guide's own #section links): the browser scrolls to it
      if (a.hash && a.pathname === window.location.pathname && a.search === window.location.search) return;
      e.preventDefault();
      const url = movedPath(a) ?? a.pathname + a.search + a.hash;
      if (window.location.pathname + window.location.search + window.location.hash !== url) window.history.pushState(null, "", url);
      show(routeFromPath(url.split(/[?#]/)[0]));
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [show]);
}
