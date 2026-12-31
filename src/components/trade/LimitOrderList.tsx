import { Badge, Button, Unread, Wait } from "@/components/ui";
import { useTakeBack } from "@/hooks/useLimitOrders";
import { useOutcomeNames } from "@/hooks/useOrderBook";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { tradeChain } from "@/lib/outcomeTrade/chains";
import { describeOrder, holdsShares, type LimitOrder } from "@/lib/outcomeTrade/limitOrders";
import type { OutcomeNames, PlacedOrder } from "@/lib/outcomeTrade/orderBook";
import { formatWeight } from "@/utils/format";
import { formatCut } from "@/utils/susdsPool";
import type { Address } from "viem";
import type { PickedOutcome } from "./OutcomeTrade";
import { Figure } from "./QuoteFigures";
import { TradeDialog } from "./TradeDialog";

type Named = LimitOrder & OutcomeNames[string];

interface Props {
  rows: PickedOutcome[];
  placed: PlacedOrder[];
  /** The order being cancelled or withdrawn, in the list or just gone from it */
  open?: PlacedOrder;
  onOpen: (order?: PlacedOrder) => void;
}

export default function LimitOrderList({ rows, placed, open, onOpen }: Props) {
  const { account, tradeExecutor } = useTradeWalletStatus();
  const { data: names, isError, isFetching, refetch } = useOutcomeNames(
    rows,
    // Those of the order in the open window too: it may be off the list by now
    [...placed, ...(open ? [open] : [])].flatMap((order) => describeOrder(tradeChain(order.chainId)!, order) ?? []),
  );

  const named = (placed: PlacedOrder): Named[] => {
    const order = describeOrder(tradeChain(placed.chainId)!, placed);
    const name = order && names?.[order.token.toLowerCase()];
    return name ? [{ ...order, ...name }] : [];
  };
  const here = placed.flatMap(named);
  const elsewhere = names ? placed.length - here.length : 0;
  const opened = open && named(open)[0];

  return (
    <>
      {placed.length > 0 && list()}
      {/* Beside the list, not in it: it outlives the last order */}
      {opened && account && tradeExecutor && (
        <TakeBackDialog order={opened} account={account} tradeExecutor={tradeExecutor} onClose={() => onOpen(undefined)} />
      )}
    </>
  );

  function list() {
    return (
      <section className="dp-one dp-orders" aria-label="Your limit orders">
        <h3 className="dp-orders-title">Your limit orders</h3>
        {here.length > 0 && (
          <ul>
            {here.map((order) => (
              <li key={`${order.chainId}-${order.id}`} className="dp-order">
                <div className="dp-order-text">
                  <p className="dp-order-what">
                    {order.side === "buy" ? "Buy" : "Sell"} {formatCut(order.shares, 18)} {order.outcome} at {formatWeight(order.price)}
                  </p>
                  {order.market && (
                    <p className="dp-order-market" title={order.market}>
                      {order.market}
                    </p>
                  )}
                </div>
                <Badge tone={order.isFilled ? "long" : "neutral"}>{order.isFilled ? "Filled" : "Waiting"}</Badge>
                <Button size="sm" onClick={() => onOpen(order)}>
                  {order.isFilled ? "Withdraw" : "Cancel"}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="dp-one-note">
          {isError
            ? <Unread onRetry={refetch} isRetrying={isFetching}>Your limit orders could not be read.</Unread>
            : !names
              ? <Wait>Reading your limit orders…</Wait>
              : here.length > 0
                ? "What they hold is not in your trade wallet, so runs, Sell all, Redeem and Withdraw leave it out."
                : ""}
          {elsewhere > 0 && ` ${elsewhere} more in other contests: open their pages to cancel or withdraw.`}
        </p>
      </section>
    );
  }
}

function TakeBackDialog({
  order, account, tradeExecutor, onClose,
}: { order: Named; account: Address; tradeExecutor: Address; onClose: () => void }) {
  const take = useTakeBack();
  const chain = tradeChain(order.chainId)!;
  const { symbol } = chain.collateral;
  const shares = `${order.outcome} shares`;
  const back = holdsShares(order) ? `${formatCut(order.shares, 18)} ${shares}` : `${formatCut(order.collateral, 18)} ${symbol}`;
  const verb = order.isFilled ? "Withdraw" : "Cancel order";
  return (
    <TradeDialog
      title={order.isFilled ? "Withdraw a filled order" : "Cancel a limit order"}
      about={order.market ?? order.outcome}
      verb={verb}
      leaveLabel={order.isFilled ? "Cancel" : "Keep it"}
      action={take}
      errorTitle={order.isFilled ? "Nothing was withdrawn" : "The order was not cancelled"}
      money="in the order"
      canSend
      onSend={() => take.mutate({ account, tradeExecutor, chain, order, name: order.outcome })}
      onClose={onClose}
      done={
        take.data && {
          title: order.isFilled ? "Withdrawn" : "Cancelled",
          hash: take.data.hash,
          figures: (
            <>
              {take.data.shares > 0n && (
                <Figure label="Back in your trade wallet">
                  {formatCut(take.data.shares, 18)} {shares}
                </Figure>
              )}
              {take.data.collateral > 0n && (
                <Figure label="Back in your trade wallet">
                  {formatCut(take.data.collateral, 18)} {symbol}
                </Figure>
              )}
            </>
          ),
        }
      }
    >
      <dl className="space-y-1.5 rounded-lg bg-sunken p-4 text-body">
        <Figure label="Order">
          {order.side === "buy" ? "Buy" : "Sell"} {formatCut(order.shares, 18)} {order.outcome}
        </Figure>
        <Figure label="Order price">
          {formatWeight(order.price)} {symbol}
        </Figure>
        <Figure label="You get back">{back}</Figure>
      </dl>
      <p className="text-body text-ink-3">
        It goes to your trade wallet.
        {!order.isFilled && " If the price is passing the order right now, part of it comes back already traded."}
      </p>
    </TradeDialog>
  );
}
