import { create } from "zustand";

const STORAGE_KEY = "deep-own-trade-at";

/** When this browser's last trade settled (ms), 0 if never. Kept across a reload: the CDN's copy of
 * the prices may still be from before it. */
export const useOwnTradeStore = create<{
  at: number;
  /** A transaction of the run under way has gone out, so it counts as a trade even if it stops */
  sent: boolean;
  noteSent: () => void;
  mark: () => void;
}>()((set) => ({
  at: stored(),
  sent: false,
  noteSent: () => set({ sent: true }),
  mark: () => {
    const at = Date.now();
    set({ at, sent: false });
    try {
      window.localStorage.setItem(STORAGE_KEY, String(at));
    } catch {
      // Private mode or a full store: the mark still holds until the page is closed
    }
  },
}));

function stored(): number {
  try {
    const at = Number(window.localStorage.getItem(STORAGE_KEY));
    // One from the future (the clock was set back) would call every price old for good
    return at > 0 && at <= Date.now() ? at : 0;
  } catch {
    return 0;
  }
}
