import type { Execution } from "@/hooks/useCheck7702Support";
import type { UniswapQuoteTradeResult } from "@/types";
import { OPTIMISM_MAX_TX_GAS } from "@/utils/constants";
import { inBatches } from "@/utils/trade";
import { isRefusal, NothingOfferedError } from "./getQuoteFast";
import { OutOfBoundsError } from "./ownNumber";
import type { OutcomeQuoter } from "./planOriginalityQuotes";
import type { QuoteFailure } from "./settleWithRetry";

/** What one sale may take in a transaction of its own, with room for the rest of it */
const MOST_GAS = (OPTIMISM_MAX_TX_GAS * 9n) / 10n;
/** What the sales of one transaction may take together. Beyond it, its last calls fail. */
const BATCH_GAS = 10_000_000n;
/** Around the swap itself: the approval, the transfers and the trade wallet's own steps */
const AROUND_SWAP = 110_000n;
/** For a quote without its gas: a pair of calls took up to 490k (fork, 2026-10-02) */
const USUAL_GAS = 490_000n;

/**
 * The pool can't buy all of a holding, so nothing of it is sold. It says no at once and says it again
 * when asked again, which is what `settleWithRetry` does not do for an `OutOfBoundsError`.
 */
export class LargerThanPoolError extends OutOfBoundsError {
  constructor(readonly side: string) {
    super();
    this.message = "The pool can't buy all of this";
  }
}

/** Prices the sale of a whole holding, at whatever the pool pays: there is no number of the person here. */
export const wholeSale =
  (ask: OutcomeQuoter): OutcomeQuoter =>
  async (...sale) => {
    const [, outcome] = sale;
    const quote = await ask(...sale).catch((error) => {
      if (error instanceof NothingOfferedError || isRefusal(error)) throw new LargerThanPoolError(outcome.symbol);
      throw error;
    });
    if (quote.isPoolEmptied || (quote.gasEstimate ?? 0n) > MOST_GAS) throw new LargerThanPoolError(outcome.symbol);
    return quote;
  };

/** What a whole sale left: holdings their pool can't buy, by market and side, and markets whose price could not be read. */
export const leftUnsold = <Row>(failures: QuoteFailure<Row>[], name: (row: Row) => string) => {
  const [tooLarge, skippedMarkets] = [new Set<string>(), new Set<string>()];
  for (const { row, error } of failures) {
    if (error instanceof LargerThanPoolError) tooLarge.add(`${name(row)} (${error.side})`);
    else skippedMarkets.add(name(row));
  }
  return { tooLarge: [...tooLarge], skippedMarkets: [...skippedMarkets] };
};

/** The transactions of a whole sale. `groups` are the calls of each of `quotes`, in the same order. */
export const saleBatches = (quotes: UniswapQuoteTradeResult[], groups: Execution[][], mostCalls: number) => {
  const gasOf = new Map(groups.map((group, i) => [group, (quotes[i].gasEstimate || USUAL_GAS) + AROUND_SWAP]));
  return inBatches(groups, { mostCalls, mostGas: BATCH_GAS, gasOf: (group) => gasOf.get(group)! });
};

/** The step's line when there was nothing to send */
export const nothingToSell = ({ tooLarge, skippedMarkets }: ReturnType<typeof leftUnsold>) =>
  skippedMarkets.length ? "No position could be priced to sell" : tooLarge.length ? "No pool can buy what you hold" : "Nothing left to sell after merging";
