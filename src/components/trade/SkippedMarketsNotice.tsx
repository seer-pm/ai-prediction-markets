import { Panel } from "@/components/ui";

/**
 * Shown after a run that went through but left markets out, so nothing is dropped without a word.
 *
 * Kept apart because they mean different things: a market whose quote failed every attempt was never
 * in the run at all, while a pruned call was in it but would have reverted on chain and was taken out
 * of its batch. A sale among those is named: the position is still held.
 */
export function SkippedMarketsNotice({
  markets,
  prunedCalls = 0,
  notSold = [],
  retry,
}: {
  /** Proposal titles whose quotes failed every attempt. */
  markets: string[];
  prunedCalls?: number;
  /** Positions whose sale was one of those calls. */
  notSold?: string[];
  /** What running again does, in the dialog's own words. */
  retry: string;
}) {
  if (!markets.length && !prunedCalls) return null;

  const positions = [...new Set(notSold)];
  const otherCalls = prunedCalls - notSold.length;
  const title = markets.length
    ? `${markets.length} market${markets.length === 1 ? " was" : "s were"} not traded`
    : positions.length
      ? `${positions.length} position${positions.length === 1 ? " was" : "s were"} not sold`
      : `${prunedCalls} call${prunedCalls === 1 ? " was" : "s were"} left out`;

  return (
    <Panel tone="info" title={title}>
      {markets.length > 0 && (
        <>
          <p>
            Their prices could not be fetched, even after retrying. That is usually the network, not
            the pools.
          </p>
          <ul className="mt-1.5 list-inside list-disc space-y-0.5">
            {markets.map((market) => (
              <li key={market}>{market}</li>
            ))}
          </ul>
        </>
      )}
      {positions.length > 0 && (
        <p className={markets.length ? "mt-1.5" : undefined}>
          Not sold, and still in your trade wallet: {positions.join(", ")}.
        </p>
      )}
      {otherCalls > 0 && (
        <p className={markets.length || positions.length ? "mt-1.5" : undefined}>
          {otherCalls} {positions.length ? "other " : ""}call{otherCalls === 1 ? "" : "s"} would have failed on chain and{" "}
          {otherCalls === 1 ? "was" : "were"} taken out of the batch.
        </p>
      )}
      <p className="mt-1.5">{retry}</p>
    </Panel>
  );
}
