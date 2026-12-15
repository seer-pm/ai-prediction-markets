import { useLayoutEffect, useRef } from "react";
import { useAccount } from "wagmi";
import { CHAIN_ID } from "@/utils/constants";

/** How long presses wait after the wallet arrives on Optimism: the rest of a double click */
export const SETTLE_MS = 600;

const hold = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

/**
 * For a moment after the wallet arrives on Optimism from another network, the page takes no press.
 *
 * Many wallets switch without asking, and what takes the place of "Switch to Optimism" is there at
 * once: the action itself (Deposit, Sell everything, Submit predictions), or a button that moved up
 * into the gap (Sell all positions under the run card). The second press of a double click would
 * land on it. Enter in a form clicks its submit button, so that waits too. Once, for the whole page:
 * window listeners run before React's, also for dialogs and menus in portals.
 */
export function useHoldPressesAfterSwitch() {
  const { chainId } = useAccount();
  const previous = useRef(chainId);

  // Before the browser paints the new button, so no press can reach it first
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = chainId;
    if (chainId !== CHAIN_ID || from === undefined || from === CHAIN_ID) return;

    window.addEventListener("click", hold, true);
    window.addEventListener("submit", hold, true);
    const stop = () => {
      window.removeEventListener("click", hold, true);
      window.removeEventListener("submit", hold, true);
    };
    const timer = setTimeout(stop, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [chainId]);
}
