import { Panel } from "@/components/ui";
import { usePlacedOrders } from "@/hooks/useOrderBook";

/**
 * In the dialogs that empty a trade wallet: its limit orders hold tokens none of them can see. Says
 * nothing while there are none.
 */
export function LimitOrdersNotice({ what }: { what: string }) {
  const { data, isUnread } = usePlacedOrders();
  if (isUnread) {
    return (
      <Panel title="Your limit orders could not be read">
        If you have any, what they hold is not {what} here. This tries again by itself; you can also look under &ldquo;Your limit
        orders&rdquo; on the contest&apos;s page.
      </Panel>
    );
  }
  if (!data?.length) return null;
  return (
    <Panel title={`${data.length} limit order${data.length === 1 ? "" : "s"} not included`}>
      What {data.length === 1 ? "it holds is" : "they hold is"} not {what} here. Cancel or withdraw {data.length === 1 ? "it" : "them"} first,
      under &ldquo;Your limit orders&rdquo; on the contest&apos;s page.
    </Panel>
  );
}
