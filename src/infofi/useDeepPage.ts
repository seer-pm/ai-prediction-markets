import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { closeSheetIn, initUI, keepHeights, listeners, makeDeep } from "./deepRuntime";
import { restoreTyped, type Typed } from "./keepTyped";
import type { DeepLive } from "./live/types";

/**
 * Draws one of deep.js's pages (the start page or the Ended contests page) into its markup.
 *
 * `draw` returns what can be asked of the drawn page; `onReturn` is called with it each time the page
 * comes back on screen, so that an address such as `/?repo=…` also works on a page that was kept
 * mounted and is not drawn again.
 */
export function useDeepPage<T>({
  data: latest,
  navigate,
  active,
  draw,
  onReturn,
}: {
  data: DeepLive | null;
  navigate: (path: string) => void;
  /** Whether the page is on screen; the app keeps it mounted behind the others */
  active: boolean;
  draw: (deep: ReturnType<typeof makeDeep>) => T;
  onReturn: (drawn: T, query: URLSearchParams) => void;
}) {
  const root = useRef<HTMLElement>(null);
  // What was typed in a search box, across a redraw (keepTyped.ts)
  const typed = useRef<Typed[]>([]);
  const onTyped = useCallback((now: Typed[]) => {
    const boxes = new Set(now.map((t) => t.box));
    typed.current = [...now, ...typed.current.filter((t) => !boxes.has(t.box))];
  }, []);
  const drawn = useRef<T | null>(null);

  // Only while the page is visible, like the contest pages: deep.js sizes the funding tree by its
  // measured width, which is 0 in a hidden view. What lands meanwhile is drawn on the way back.
  const [data, setData] = useState(active ? latest : null);
  if (active && latest && latest !== data) setData(latest);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !data) return;
    const ls = listeners();
    const release = keepHeights(el);
    drawn.current = draw(makeDeep(el, "contests", data, undefined, { navigate, listen: ls.listen }));
    initUI(el);
    const stopRestoring = restoreTyped(el, typed);
    return () => {
      drawn.current = null;
      stopRestoring();
      ls.off();
      release();
      // The redraw throws this markup away: a sheet open in it would leave only its scrim
      closeSheetIn(el);
    };
    // Redrawn when the data changes: the pool figures land shortly after the prices
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const wasActive = useRef(active);
  useEffect(() => {
    const back = active && !wasActive.current;
    wasActive.current = active;
    if (back && drawn.current) onReturn(drawn.current, new URLSearchParams(window.location.search));
    // Only the return counts: the address can change while the page stays on screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return { root, data, onTyped };
}
