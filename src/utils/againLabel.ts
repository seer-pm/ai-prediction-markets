import { errorKind } from "./errors";
import { isWalletStop } from "./walletGuard";

/** The button's own words, or "Try again" once the last try is over and changed nothing */
export const againLabel = (label: string, error?: unknown) =>
  !error || isWalletStop(error) || errorKind(error) === "unknown" ? label : "Try again";
