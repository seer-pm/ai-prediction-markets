import { DECIMALS } from "@/utils/constants";
import { formatUnits, parseUnits } from "viem";

/** A billionth of a token. Plain numbers are off by far less than this at any size traded here. */
const ROUNDING = 10n ** BigInt(DECIMALS - 9);

/**
 * A size worked out in plain numbers, as the amount to trade: never more than `available`, and all of
 * it when the two differ only by rounding. A plain number keeps about 16 digits and a balance has 18
 * decimals, so "everything" came out a hair above the balance about half the time, and the wallet
 * refuses that sale whole.
 */
export const exactAmount = (volume: number, available: bigint): string => {
  const wanted = parseUnits(volume.toFixed(15), DECIMALS);
  return formatUnits(wanted > available - ROUNDING ? available : wanted, DECIMALS);
};
