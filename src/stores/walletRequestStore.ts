import { useEffect } from "react";
import { create } from "zustand";

/**
 * "Connect wallet" pressed on the first screen, before the wallet code has loaded: the app takes
 * over at once and opens the wallet modal.
 */
export const useWalletRequestStore = create<{
  requested: boolean;
  /** The wallet code could not be had: nothing is coming that could answer a request */
  unavailable: boolean;
  request: () => void;
  clear: () => void;
  giveUp: () => void;
}>()((set) => ({
  requested: false,
  unavailable: false,
  request: () => set(({ unavailable }) => ({ requested: !unavailable })),
  clear: () => set({ requested: false }),
  giveUp: () => set({ requested: false, unavailable: true }),
}));

/**
 * A wallet that reconnected by itself has answered the request: left standing, it would open the
 * wallet modal much later, when the user disconnects and "Connect wallet" is drawn again.
 */
export function useDropRequestOnceConnected(isConnected: boolean) {
  const { requested, clear } = useWalletRequestStore();
  useEffect(() => {
    if (isConnected && requested) clear();
  }, [isConnected, requested, clear]);
}
