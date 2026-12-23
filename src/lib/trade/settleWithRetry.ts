import { TradeError } from "@/utils/errors";
import { OutOfBoundsError } from "./ownNumber";

/** How many times a market is priced before it is reported as skipped. */
export const QUOTE_ATTEMPTS = 3;
/** Pause before each retry, multiplied by the attempt number. */
const RETRY_DELAY_MS = 1000;

/** A market the run could not price, after every attempt. */
export interface QuoteFailure<Row> {
  row: Row;
  error: unknown;
}

/**
 * Run `task` over every item and retry the ones that threw, up to `QUOTE_ATTEMPTS` in all.
 *
 * Quotes for a whole contest go out at once, several eth_calls per leg, and a few of them fail on a
 * busy RPC. Before this, a failed quote was turned into "no trade" on the spot, so on 2026-11-27
 * three of 55 Zcash Round 2 markets were left out of a run without a word; their pools quoted
 * normally a minute later. A retry goes out with only the failures, so it is far lighter than the
 * first pass. What still fails is returned, for the run to name.
 *
 * Not retried: a trade that would go past the person's number (`OutOfBoundsError`).
 *
 * Results keep the order of `items`.
 */
export const settleWithRetry = async <T, R>(
  items: T[],
  task: (item: T) => Promise<R>,
): Promise<{ done: { item: T; value: R }[]; failed: { item: T; error: unknown }[] }> => {
  const values = new Map<number, R>();
  let pending = items.map((item, index) => ({ item, index }));
  let failed: { item: T; index: number; error: unknown }[] = [];
  const final: typeof failed = [];

  for (let attempt = 0; attempt < QUOTE_ATTEMPTS && pending.length; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
    const results = await Promise.allSettled(pending.map(({ item }) => task(item)));
    failed = [];
    results.forEach((result, i) => {
      if (result.status === "fulfilled") values.set(pending[i].index, result.value);
      else {
        const list = result.reason instanceof OutOfBoundsError ? final : failed;
        list.push({ ...pending[i], error: result.reason });
      }
    });
    pending = failed;
  }

  return {
    done: [...values.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, value]) => ({ item: items[index], value })),
    failed: [...final, ...failed]
      .sort((a, b) => a.index - b.index)
      .map(({ item, error }) => ({ item, error })),
  };
};

/** Each skipped market once, by the name the user knows it by. */
export const skippedNames = <Row>(failures: QuoteFailure<Row>[], name: (row: Row) => string) => [
  ...new Set(failures.map(({ row }) => name(row))),
];

/** Whether a row's presale was held back. Its pool has moved, so the rest of the run leaves it too. */
export const wasHeldBack = <Row>(row: Row, presaleFailed: QuoteFailure<Row>[]) =>
  presaleFailed.some((failure) => failure.row === row && failure.error instanceof OutOfBoundsError);

/**
 * What a run left out, each market once: those whose quotes failed, and those held back because no
 * trade could be sized that stays within the person's number.
 */
export const leftOut = <Row>(failures: QuoteFailure<Row>[], name: (row: Row) => string) => {
  const heldBackMarkets = skippedNames(
    failures.filter(({ error }) => error instanceof OutOfBoundsError),
    name,
  );
  return {
    heldBackMarkets,
    skippedMarkets: skippedNames(failures, name).filter((market) => !heldBackMarkets.includes(market)),
  };
};

/** Every market that had something to do was left out: that, not the amount, is the cause. */
export const nothingPricedError = <Row>(
  failures: QuoteFailure<Row>[],
  [one, many]: [string, string],
  nothingDone: string,
) => {
  const single = failures.length === 1;
  const count = `${failures.length} ${single ? one : many}`;
  return failures.every(({ error }) => error instanceof OutOfBoundsError)
    ? new TradeError(
        `${count} ${single ? "was" : "were"} held back, and nothing else had a trade to make.`,
        `No trade would have stayed within your number, usually because a price moved while the run was being prepared. ${nothingDone}. Try again in a minute.`,
      )
    : new TradeError(
        `${count} could not be priced, and nothing else had a trade to make.`,
        `Their prices could not be read, after ${QUOTE_ATTEMPTS} tries each. That is usually the network, not the pools. ${nothingDone}. Try again in a minute.`,
      );
};
