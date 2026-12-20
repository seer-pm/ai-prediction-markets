import { OptimismAction } from "@/components/OptimismAction";
import { Button, Dialog, ErrorPanel, Panel, TxLink } from "@/components/ui";
import { useCanLeave } from "@/hooks/useCanLeave";
import { useOutcomeQuote, useTradeOutcome } from "@/hooks/useOutcomeTrade";
import { isQuote, type Order } from "@/lib/outcomeTrade/quote";
import { UnconfirmedError } from "@/utils/errors";
import { formatCut } from "@/utils/susdsPool";
import { isWalletStop } from "@/utils/walletGuard";
import type { Address } from "viem";
import { Figure, QuoteFigures } from "./QuoteFigures";

interface Props {
  order: Order;
  /** The outcome's name, and the market's */
  name: string;
  about: string;
  account: Address;
  tradeExecutor: Address;
  onDone: () => void;
  onClose: () => void;
}

/** The last look before the wallet asks: the figures as they are now, and what the trade did afterwards */
export function OutcomeTradeConfirm({ order, name, about, account, tradeExecutor, onDone, onClose }: Props) {
  const trade = useTradeOutcome();
  const isOver = trade.isSuccess || trade.error instanceof UnconfirmedError;
  const { data, isError } = useOutcomeQuote(isOver ? undefined : order);
  const quote = isQuote(data) ? data : undefined;
  const { canLeave, leave } = useCanLeave(trade.isPending, trade.reset);
  const isBuy = order.side === "buy";
  const verb = isBuy ? `Buy ${name}` : `Sell ${name}`;
  const { symbol } = order.chain.collateral;
  const [paid, got] = isBuy ? [symbol, `${name} shares`] : [`${name} shares`, symbol];

  const close = leave((open) => {
    if (!open) onClose();
  });
  const send = () => {
    if (trade.isPending || !quote) return;
    trade.mutate({ account, tradeExecutor, quote, name }, { onSuccess: onDone });
  };

  return (
    <Dialog
      open
      onOpenChange={close}
      title={verb}
      description={about}
      size="sm"
      dismissible={canLeave}
      footer={
        <>
          <Button onClick={() => close(false)} disabled={!canLeave} fullWidth>
            {isOver ? "Close" : "Cancel"}
          </Button>
          {/* Sent and not confirmed can still go through, so it is not offered a second time */}
          {!isOver && (
            <OptimismAction busy={trade.isPending} error={trade.error}>
              <Button variant="primary" loading={trade.isPending} disabled={trade.isPending || !quote} onClick={send} fullWidth>
                {verb}
              </Button>
            </OptimismAction>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {trade.isError && !isWalletStop(trade.error) && (
          <ErrorPanel title="The trade did not go through" error={trade.error} onDismiss={isOver ? undefined : trade.reset} />
        )}
        {trade.isSuccess && (
          <Panel tone="success" title={isBuy ? "Bought" : "Sold"}>
            <div role="status" className="space-y-1.5">
              <dl className="space-y-1">
                <Figure label={isBuy ? "You paid" : "You sold"}>
                  {formatCut(trade.data.paid, 18)} {paid}
                </Figure>
                <Figure label="You received">
                  {formatCut(trade.data.got, 18)} {got}
                </Figure>
              </dl>
              <p>
                <TxLink hash={trade.data.hash} />
              </p>
            </div>
          </Panel>
        )}
        {!isOver &&
          (quote ? (
            <>
              <QuoteFigures quote={quote} name={name} withPay />
              <p className="text-body text-ink-3">
                From your trade wallet, in one transaction. If it would pay less than &ldquo;At least&rdquo;, nothing is traded.
              </p>
            </>
          ) : (
            <p className="text-body text-ink-3" role="status">
              {data
                ? "There is no longer enough liquidity for this amount."
                : isError
                  ? "The price could not be read. This tries again by itself."
                  : "Checking the price…"}
            </p>
          ))}
      </div>
    </Dialog>
  );
}
