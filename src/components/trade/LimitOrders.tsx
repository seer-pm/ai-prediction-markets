import ErrorBoundary from "@/components/ErrorBoundary";
import { usePlacedOrders } from "@/hooks/useOrderBook";
import type { PlacedOrder } from "@/lib/outcomeTrade/orderBook";
import { lazy, Suspense, useState } from "react";
import type { PickedOutcome } from "./OutcomeTrade";

const LimitOrderList = lazy(() => import("./LimitOrderList"));

/**
 * The trade wallet's limit orders, in the trade card of an open or ended contest: a filled order still
 * holds what it bought, so it must be found after the contest too. Nothing while there are none.
 */
export function LimitOrders({ rows }: { rows: PickedOutcome[] }) {
  const { data } = usePlacedOrders();
  // Kept here: an order leaves the list as it is cancelled or withdrawn, and its receipt must stay
  const [open, setOpen] = useState<PlacedOrder>();
  if (!data?.length && !open) return null;
  return (
    <ErrorBoundary fallback={() => <p className="dp-one-note">Your limit orders could not be shown. Reload the page to try again.</p>}>
      <Suspense fallback={null}>
        <LimitOrderList rows={rows} placed={data ?? []} open={open} onOpen={setOpen} />
      </Suspense>
    </ErrorBoundary>
  );
}
