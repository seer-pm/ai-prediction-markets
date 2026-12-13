import { create } from "zustand";

/**
 * "Connect wallet" pressed on the first screen, before the wallet code has loaded: the app takes
 * over at once and opens the wallet modal.
 */
export const useWalletRequestStore = create<{
  requested: boolean;
  request: () => void;
  clear: () => void;
}>()((set) => ({
  requested: false,
  request: () => set({ requested: true }),
  clear: () => set({ requested: false }),
}));
