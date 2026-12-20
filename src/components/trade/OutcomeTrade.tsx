import ErrorBoundary from "@/components/ErrorBoundary";
import { ChevronDownIcon } from "@/components/ui/icons";
import { useTradeMarket } from "@/hooks/useTradeMarket";
import { cn } from "@/utils/cn";
import type { SeerRef } from "@/utils/seerLinks";
import { lazy, Suspense, useId, useState } from "react";

const OutcomeTradeForm = lazy(() => import("./OutcomeTradeForm"));

export interface PickedOutcome {
  name: string;
  seer: SeerRef;
}

/**
 * Under a contest's run actions: buy or sell the one outcome picked on the page, from the trade wallet.
 * Closed until asked for, and only then is its code loaded. What it can do comes from the market itself,
 * so a new contest needs nothing here.
 */
export function OutcomeTrade({ picked }: { picked: PickedOutcome }) {
  const { data: market } = useTradeMarket(picked.seer);
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();

  // Nothing is better than a control that cannot work. A market paid for with another market's token
  // (Round 3, L2) would need a full set of that one minted first; its direct Seer link stays.
  if (!market || market.isConditional || market.isSettled) return null;

  return (
    <section className="dp-one" aria-label="Buy or sell one outcome">
      <button
        type="button"
        className="dp-one-toggle"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => setIsOpen(!isOpen)}
      >
        Buy or sell one outcome
        <ChevronDownIcon className={cn("dp-one-chevron", isOpen && "is-open")} />
      </button>
      <div id={id} hidden={!isOpen}>
        {isOpen && (
          <ErrorBoundary
            fallback={() => <p className="dp-one-note">This part could not be loaded. Reload the page to try again.</p>}
          >
            <Suspense fallback={<p className="dp-one-note" role="status">Loading…</p>}>
              <OutcomeTradeForm
                // Another market is another form: nothing typed for one carries over to the next
                key={`${picked.seer.id}-${picked.seer.outcome ?? 0}`}
                picked={picked}
                market={market}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
    </section>
  );
}
