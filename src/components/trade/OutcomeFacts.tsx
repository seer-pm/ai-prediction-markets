import type { CsvTrade } from "@/components/contest/contestState";
import { useTokensBalances } from "@/hooks/useTokensBalances";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import type { TradeMarket } from "@/lib/outcomeTrade/market";
import { formatCut } from "@/utils/susdsPool";
import { useMemo } from "react";
import type { PickedOutcome } from "./OutcomeTrade";

export interface PricedOutcome extends PickedOutcome {
  /** What the outcome is called within its market: "More original" */
  label: string;
  /** Its price now, in percent */
  price?: number | null;
}

interface Props {
  picked: PickedOutcome;
  /** Every outcome the page has figures for; those of the picked one's market are shown */
  rows: PricedOutcome[];
  market?: TradeMarket | null;
  /** The contest's entries, in its own word: "repositories" */
  unit: string;
  csv: CsvTrade;
  /** The market could not be read, so what it allows is not known: asks again */
  onRetry?: () => void;
}

/**
 * The card of a contest whose outcomes can't be traded one at a time (they are paid for with another
 * market's token): the picked one's prices, what the trade wallet holds of it, and how it is traded.
 */
export function OutcomeFacts({ picked, rows, market, unit, csv, onRetry }: Props) {
  const { tradeExecutor } = useTradeWalletStatus();
  const shown = rows.filter(({ seer }) => seer.id.toLowerCase() === picked.seer.id.toLowerCase());
  const outcomes = market?.outcomes;
  const tokens = useMemo(() => outcomes?.map(({ token }) => token), [outcomes]);
  const { data: balances } = useTokensBalances(tradeExecutor, tokens);
  // A failed read comes back empty: then nothing is said about it, never "0"
  const heldOf = (index: number | undefined) => balances?.[outcomes?.findIndex((o) => o.index === index) ?? -1];

  return (
    <section className="dp-one dp-facts" aria-label={picked.name}>
      <p className="dp-one-name" title={picked.name}>
        {picked.name}
      </p>
      <dl className="dp-facts-list">
        {shown.map(({ label, price, seer }) => {
          const held = heldOf(seer.outcome);
          return (
            <div key={`${seer.outcome}-${label}`}>
              <dt>{label}</dt>
              <dd>
                {typeof price === "number" ? `${price.toFixed(1)}%` : "No price"}
                {held !== undefined && <small>You hold {formatCut(held, 18)}</small>}
              </dd>
            </div>
          );
        })}
      </dl>
      {onRetry && (
        <p className="dp-one-note" role="status">
          This market could not be read, so it can't be traded here now.{" "}
          <button type="button" className="dp-link" onClick={onRetry}>
            Try again
          </button>
        </p>
      )}
      {market?.isSettled && <p className="dp-one-note">This market has settled: there is nothing left to trade in it.</p>}
      {!onRetry && !market?.isSettled && csv.state && (
        <p className="dp-one-note">
          This contest is traded for many {unit} at once.{" "}
          <button type="button" className="dp-link" onClick={() => csv.setOpen(true)}>
            Trade with CSV
          </button>
        </p>
      )}
    </section>
  );
}
