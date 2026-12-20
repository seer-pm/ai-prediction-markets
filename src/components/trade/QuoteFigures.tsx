import { HIGH_IMPACT } from "@/lib/outcomeTrade/pools";
import type { Quote } from "@/lib/outcomeTrade/quote";
import { formatWeight } from "@/utils/format";
import { formatCut, formatGap } from "@/utils/susdsPool";
import type { ReactNode } from "react";

export const Figure = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="text-ink-3">{label}</dt>
    <dd className="text-right font-mono text-ink">{children}</dd>
  </div>
);

/** What an order would do at this moment, in the form and again before it is confirmed */
export function QuoteFigures({ quote, name, withPay }: { quote: Quote; name: string; withPay?: boolean }) {
  const { symbol } = quote.chain.collateral;
  const shares = `${name} shares`;
  const [paid, got] = quote.side === "buy" ? [symbol, shares] : [shares, symbol];
  return (
    <div className="space-y-2">
      <dl className="space-y-1.5 rounded-lg bg-sunken p-4 text-body">
        {withPay && (
          <Figure label={quote.side === "buy" ? "You pay" : "You sell"}>
            {formatCut(quote.amountIn, 18)} {paid}
          </Figure>
        )}
        <Figure label="You receive">
          {formatCut(quote.out, 18)} {got}
        </Figure>
        <Figure label="At least">
          {formatCut(quote.minOut, 18)} {got}
        </Figure>
        <Figure label="Price now">
          {formatWeight(quote.price)} {symbol}
        </Figure>
        <Figure label="Your average price">
          {formatWeight(quote.average)} {symbol}
        </Figure>
        <Figure label="Price impact, fee included">{formatGap(quote.impact)}</Figure>
      </dl>
      {quote.isPastMain && (
        <p className="text-body text-ink-3">
          The contest's own pool can't take this much, so it goes to Seer's limit-order pool. That is allowed
          while your average price is less than {HIGH_IMPACT * 100}% worse than the price now.
        </p>
      )}
      {quote.impact >= HIGH_IMPACT && (
        <p className="text-body text-short" role="status">
          This amount moves the price a lot. A smaller one gets a better price.
        </p>
      )}
    </div>
  );
}
