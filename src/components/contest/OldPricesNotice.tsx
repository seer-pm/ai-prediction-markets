import { Button, Panel } from "@/components/ui";
import { useOwnTradeStore } from "@/stores/ownTradeStore";

/** Where a contest panel's prices stand: what a hook hands to `OldPricesNotice` */
export interface PricesState {
  /** When the prices shown were true (ms); absent on ones kept by an older build of the app */
  asOf?: number;
  /** The contest has paid out: its prices are final, however old */
  settled: boolean;
  isFetching: boolean;
  /** Why the last refresh failed, if it did */
  error: Error | null;
  retry: () => unknown;
}

const clock = (at: number) =>
  new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Says so when the prices on the panel are from before the user's own last trade, or could not be
 * refreshed. A failed refresh used to take the whole panel away, open dialog included; keeping the
 * panel without this would pass old prices off as current ones.
 */
export function OldPricesNotice({ asOf, settled, isFetching, error, retry }: PricesState) {
  const tradedAt = useOwnTradeStore((state) => state.at);
  const beforeTrade = (asOf ?? 0) < tradedAt;
  if (settled || (!error && !beforeTrade)) return null;

  return (
    <Panel
      tone={error ? "error" : "info"}
      title={beforeTrade ? "These prices are from before your last trade" : "The prices could not be refreshed"}
      actions={
        <Button size="sm" onClick={() => void retry()} loading={isFetching} disabled={isFetching}>
          Try again
        </Button>
      }
    >
      {asOf ? `They were read on ${clock(asOf)}` : "They are from an earlier visit"}
      {beforeTrade && (error ? " and could not be refreshed" : ", and newer ones have not come in yet")}. A run
      reads the current prices before it works out any amount, and stops if it cannot.
    </Panel>
  );
}
