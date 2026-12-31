import { Wait } from "@/components/ui";
import { useOutcomeQuote, useTradeOutcome } from "@/hooks/useOutcomeTrade";
import { isQuote, type Order } from "@/lib/outcomeTrade/quote";
import { isOver } from "@/lib/outcomeTrade/send";
import { formatCut } from "@/utils/susdsPool";
import type { Address } from "viem";
import { Figure, QuoteFigures } from "./QuoteFigures";
import { TradeDialog } from "./TradeDialog";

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
  const { data, isError } = useOutcomeQuote(isOver(trade) ? undefined : order);
  const quote = isQuote(data) ? data : undefined;
  const isBuy = order.side === "buy";
  const verb = isBuy ? `Buy ${name}` : `Sell ${name}`;
  const { symbol } = order.chain.collateral;
  const [paid, got] = isBuy ? [symbol, `${name} shares`] : [`${name} shares`, symbol];

  return (
    <TradeDialog
      title={verb}
      about={about}
      verb={verb}
      action={trade}
      errorTitle="The trade did not go through"
      canSend={!!quote}
      onSend={() => quote && trade.mutate({ account, tradeExecutor, quote, name }, { onSuccess: onDone })}
      onClose={onClose}
      done={
        trade.data && {
          title: isBuy ? "Bought" : "Sold",
          hash: trade.data.hash,
          figures: (
            <>
              <Figure label={isBuy ? "You paid" : "You sold"}>
                {formatCut(trade.data.paid, 18)} {paid}
              </Figure>
              <Figure label="You received">
                {formatCut(trade.data.got, 18)} {got}
              </Figure>
            </>
          ),
        }
      }
    >
      {quote ? (
        <>
          <QuoteFigures quote={quote} name={name} withPay />
          <p className="text-body text-ink-3">
            From your trade wallet, in one transaction. If it would pay less than &ldquo;At least&rdquo;, nothing is traded.
          </p>
        </>
      ) : (
        <p className="text-body text-ink-3">
          {data || isError ? (
            <span role="status">
              {data
                ? "There is no longer enough liquidity for this amount."
                : "The price could not be read. This tries again by itself."}
            </span>
          ) : (
            <Wait>Checking the price…</Wait>
          )}
        </p>
      )}
    </TradeDialog>
  );
}
