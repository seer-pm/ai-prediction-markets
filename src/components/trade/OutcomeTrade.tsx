import ErrorBoundary from "@/components/ErrorBoundary";
import { Wait } from "@/components/ui/StateBox";
import type { TradeMarket } from "@/lib/outcomeTrade/market";
import type { SeerRef } from "@/utils/seerLinks";
import { lazy, Suspense } from "react";

const OutcomeTradeForm = lazy(() => import("./OutcomeTradeForm"));

export interface PickedOutcome {
  name: string;
  seer: SeerRef;
}

/**
 * The contest card's own trade form: buy or sell the one outcome picked above it, from the trade wallet.
 * The page shows it only where the market can be traded this way.
 */
export function OutcomeTrade({ picked, market }: { picked: PickedOutcome; market: TradeMarket }) {
  return (
    <section className="dp-one" aria-label="Buy or sell one outcome">
      <ErrorBoundary
        fallback={() => <p className="dp-one-note">This part could not be loaded. Reload the page to try again.</p>}
      >
        <Suspense fallback={<p className="dp-one-note"><Wait>Opening the form…</Wait></p>}>
          <OutcomeTradeForm
            // Another market is another form: nothing typed for one carries over to the next
            key={`${picked.seer.id}-${picked.seer.outcome ?? 0}`}
            picked={picked}
            market={market}
          />
        </Suspense>
      </ErrorBoundary>
    </section>
  );
}
