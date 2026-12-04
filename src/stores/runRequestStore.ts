import { create } from "zustand";

type RunRequestStore = {
  /** A contest whose upload dialog should open as soon as its workspace is on screen. */
  uploadFor: string | null;
  requestUpload: (contestId: string) => void;
  clearUpload: () => void;
};

/**
 * A one-shot "open the upload dialog" for the Run page, which lives outside the contest panels
 * and so cannot reach their dialog state. Consumed by that contest's `ContestBar` on arrival, like
 * `contestTabStore`'s tab requests. Not persisted, for the same reason.
 */
export const useRunRequestStore = create<RunRequestStore>()((set) => ({
  uploadFor: null,
  requestUpload: (contestId) => set({ uploadFor: contestId }),
  clearUpload: () => set({ uploadFor: null }),
}));
