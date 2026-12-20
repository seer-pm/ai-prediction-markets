import { Panel } from "@/components/ui";

/**
 * Shown after a run that went through but left markets out, so nothing is dropped without a word.
 *
 * Kept apart because they mean different things: a market whose quote failed every attempt, or that
 * had no trade within the number given, was never in the run at all, while a pruned call was in it but would have reverted on chain and was taken out
 * of its batch. A sale among those is named: the position is still held.
 */
export function SkippedMarketsNotice({
  markets,
  heldBack = [],
  prunedCalls = 0,
  notSold = [],
  salesOnly = false,
  retry,
}: {
  /** Proposal titles whose quotes failed every attempt. */
  markets: string[];
  /** Markets where no trade could be sized that stays within the person's number. */
  heldBack?: string[];
  prunedCalls?: number;
  /** Positions whose sale was one of those calls. */
  notSold?: string[];
  /** The run sold from the balance, and nothing after that had a trade to make. */
  salesOnly?: boolean;
  /** What running again does, in the dialog's own words. */
  retry: string;
}) {
  const notTraded = markets.length + heldBack.length;
  if (!notTraded && !prunedCalls && !salesOnly) return null;

  const positions = [...new Set(notSold)];
  const otherCalls = prunedCalls - notSold.length;
  const title = notTraded
    ? `${notTraded} market${notTraded === 1 ? " was" : "s were"} not traded`
    : positions.length
      ? `${positions.length} position${positions.length === 1 ? " was" : "s were"} not sold`
      : prunedCalls
        ? `${prunedCalls} call${prunedCalls === 1 ? " was" : "s were"} left out`
        : "Only sales were made";

  return (
    <Panel tone="info" title={title}>
      {salesOnly && (
        <p className="mb-1.5">
          The run sold from what you already hold, and that went through.{" "}
          {notTraded ? "Nothing was traded after it" : "After that no market had a trade left to make"}, so
          the amount you entered was not used.
        </p>
      )}
      {markets.length > 0 && (
        <>
          <p>
            Their prices could not be fetched, even after retrying. That is usually the network, not
            the pools.
          </p>
          <Names of={markets} />
        </>
      )}
      {heldBack.length > 0 && (
        <>
          <p className={markets.length ? "mt-1.5" : undefined}>
            No trade could be sized that stays within your number, so none was made. That is usually
            a price that moved while the run was being prepared.
          </p>
          <Names of={heldBack} />
        </>
      )}
      {positions.length > 0 && (
        <p className={notTraded ? "mt-1.5" : undefined}>
          Not sold, and still in your trade wallet: {positions.join(", ")}.
        </p>
      )}
      {otherCalls > 0 && (
        <p className={notTraded || positions.length ? "mt-1.5" : undefined}>
          {otherCalls} {positions.length ? "other " : ""}call{otherCalls === 1 ? "" : "s"} would have failed on chain and{" "}
          {otherCalls === 1 ? "was" : "were"} taken out of the batch.
        </p>
      )}
      {(notTraded > 0 || prunedCalls > 0) && <p className="mt-1.5">{retry}</p>}
    </Panel>
  );
}

const Names = ({ of: markets }: { of: string[] }) => (
  <ul className="mt-1.5 list-inside list-disc space-y-0.5">
    {markets.map((market) => (
      <li key={market}>{market}</li>
    ))}
  </ul>
);
