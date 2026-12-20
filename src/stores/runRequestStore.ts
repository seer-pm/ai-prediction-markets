import { create } from "zustand";

export interface RunFile {
  contestId: string;
  name: string;
  text: string;
}

type RunRequestStore = {
  /** A contest whose upload dialog should open as soon as its workspace is on screen. */
  uploadFor: string | null;
  /** The predictions read on the Run page, for that dialog to load by the same path as a file. */
  file: RunFile | null;
  requestUpload: (contestId: string, file?: { name: string; text: string } | null) => void;
  clearUpload: () => void;
  clearFile: () => void;
};

/**
 * A one-shot "open the upload dialog" for the Run page, which lives outside the contest panels
 * and so cannot reach their dialog state. Consumed by that contest's `ContestBar` on arrival, like
 * `contestTabStore`'s tab requests. Not persisted, for the same reason.
 */
export const useRunRequestStore = create<RunRequestStore>()((set) => ({
  uploadFor: null,
  file: null,
  requestUpload: (contestId, file) =>
    set({ uploadFor: contestId, file: file ? { contestId, name: file.name, text: file.text } : null }),
  clearUpload: () => set({ uploadFor: null }),
  clearFile: () => set({ file: null }),
}));
