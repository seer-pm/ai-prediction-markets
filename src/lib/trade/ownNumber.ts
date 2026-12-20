/** How far past the person's own number a trade may carry a pool, for rounding and small moves. */
export const MAX_PAST_NUMBER = 0.02;
/** No sale goes below this price */
const LOWEST_SALE = 0.001;

/**
 * No trade could be sized that stays within the person's number, so none was made. Asking again at
 * once gives the same answer, so `settleWithRetry` does not.
 */
export class OutOfBoundsError extends Error {
  constructor() {
    super("No trade here stays within the number given");
  }
}

/**
 * The pool price a trade may not go past: the person's own price for the outcome, give or take
 * `MAX_PAST_NUMBER`. A sale always has one too, for a number near 0 (`LOWEST_SALE`): without it a swap
 * larger than the pool walks on to the far end of the price range, which takes more gas than it has.
 */
export const numberLimit = (swapType: "buy" | "sell", ownPrice: number, outcomeIsToken0: boolean) => {
  const price = swapType === "buy" ? ownPrice + MAX_PAST_NUMBER : Math.max(ownPrice - MAX_PAST_NUMBER, LOWEST_SALE);
  // Every token here has 18 decimals
  const sqrtPriceX96 = BigInt(Math.floor(Math.sqrt(outcomeIsToken0 ? price : 1 / price) * 2 ** 96));
  const isRising = (swapType === "buy") === outcomeIsToken0;
  return {
    sqrtPriceX96,
    isPast: (after: bigint) => (isRising ? after > sqrtPriceX96 : after < sqrtPriceX96),
  };
};
