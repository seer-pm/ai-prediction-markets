import { Panel } from "@/components/ui";
import { usePlacedOrders } from "@/hooks/useOrderBook";

/**
 * In the dialogs that empty a trade wallet: its limit orders hold tokens none of them can see. Says
 * nothing while there are none.
 */
export function LimitOrdersNotice({ what }: { what: string }) {
  const { data } = usePlacedOrders();
  if (!data?.length) return null;
  return (
    <Panel title={`${data.length} limit order${data.length === 1 ? "" : "s"} not included`}>
      What {data.length === 1 ? "it holds is" : "they hold is"} not {what} here. Cancel or withdraw {data.length === 1 ? "it" : "them"} first,
      under &ldquo;Your limit orders&rdquo; on the contest&apos;s page.
    </Panel>
  );
}
