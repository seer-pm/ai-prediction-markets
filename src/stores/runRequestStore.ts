import { create } from "zustand";

/** A predictions file as it was read on the Run page */
export interface PredictionFile {
  name: string;
  text: string;
}

type RunRequestStore = {
  /** A contest to load this file into, or to ask for one, as soon as its workspace is on screen. */
  request: { contestId: string; file?: PredictionFile } | null;
  requestRun: (contestId: string, file?: PredictionFile) => void;
  clearRequest: () => void;
};

/**
 * A one-shot "run it in this contest" for the Run page, which lives outside the contest panels and so
 * cannot reach their predictions or their dialogs. Consumed by that contest's `GenericCSVUpload` on
 * arrival, like `contestTabStore`'s tab requests. Not persisted, for the same reason.
 */
export const useRunRequestStore = create<RunRequestStore>()((set) => ({
  request: null,
  requestRun: (contestId, file) => set({ request: { contestId, file } }),
  clearRequest: () => set({ request: null }),
}));
