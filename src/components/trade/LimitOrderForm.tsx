import { AmountInput, Button } from "@/components/ui";
import { usePlaceOrder } from "@/hooks/useLimitOrders";
import { useLasting } from "@/hooks/useLasting";
import { useEarlierPrices } from "@/hooks/useOrderBook";
import { useRecheckAmount } from "@/hooks/useRecheckAmount";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import type { TradeChain } from "@/lib/outcomeTrade/chains";
import { isBetter, isWaiting, movedFrom, planOrder, priceBound, type LimitPlan } from "@/lib/outcomeTrade/limitOrders";
import type { Outcome } from "@/lib/outcomeTrade/market";
import type { LimitPool } from "@/lib/outcomeTrade/orderBook";
import { isToken0, type Side } from "@/lib/outcomeTrade/pools";
import { formatWeight, safeParseUnits } from "@/utils/format";
import { formatCut } from "@/utils/susdsPool";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { formatUnits, parseUnits, type Address } from "viem";
import { Figure } from "./QuoteFigures";
import { TradeDialog } from "./TradeDialog";

/** Below this the figures round to nothing */
const SMALLEST = "0.01";

const roundTo4 = (price: number, side: Side) => (side === "buy" ? Math.floor : Math.ceil)(price * 1e4 - (side === "buy" ? 0 : 1e-6)) / 1e4;

interface Props {
  chain: TradeChain;
  side: Side;
  outcome: Outcome;
  about: string;
  account?: Address;
  tradeExecutor?: Address;
  canTrade: boolean;
  /** What the card's own steps still have to do first, in the button's place */
  needs?: ReactNode;
  pool: LimitPool;
  /** The pool takes no orders any more: `pool` is how it last was */
  isGone: boolean;
}

/** Buy or sell at a price that is not there yet: Seer's two fields, the price and the shares */
export default function LimitOrderForm({ chain, side, outcome, about, account, tradeExecutor, canTrade, needs, pool, isGone }: Props) {
  const formId = useId();
  const [confirming, setConfirming] = useState<LimitPlan>();
  const { symbol, address: collateral } = chain.collateral;
  const outcomeIsToken0 = isToken0(outcome.token, collateral);
  const { tickSpacing } = pool.key;
  const now = pool.price;
  const bound = priceBound(side, tickSpacing, outcomeIsToken0, pool.tick, now);
  const earlier = useEarlierPrices(chain, outcome.token);
  const before = movedFrom(side, now, earlier.data);
  const isUncompared = useLasting(!earlier.data, 1000);
  // Never names a price that only a sudden move has made possible, or may have as far as is known
  const named = !earlier.data ? undefined : before === undefined ? bound : side === "buy" ? Math.min(bound, before) : Math.max(bound, before);

  const {
    register, handleSubmit, formState: { errors, isValid }, watch, setValue, trigger, getValues,
  } = useForm<{ price: string; amount: string }>({ mode: "onChange", defaultValues: { price: "", amount: "" } });

  const balance = useTokenBalance({ address: canTrade ? tradeExecutor : undefined, token: side === "buy" ? collateral : outcome.token });
  const held = canTrade ? balance.data?.value : undefined;
  useRecheckAmount({ getValues, trigger }, held, balance.isError);

  const price = Number(watch("price"));
  const shares = safeParseUnits(watch("amount"), 18);
  const plan = (amount: bigint, at = price) =>
    at > 0 && at < 1 && amount > 0n ? planOrder({ side, key: pool.key, token: outcome.token, price: at, shares: amount }) : undefined;
  const waits = (p: LimitPlan) => isWaiting(p.tick, tickSpacing, p.zeroForOne, pool.tick) && isBetter(side, p.price, now);
  const typed = plan(shares);
  const shown = typed && waits(typed) && shares >= parseUnits(SMALLEST, 18) ? typed : undefined;

  // The price in the pool moves on its own, and what is typed may not be waiting any more
  useEffect(() => {
    if (getValues("price")) void trigger("price");
  }, [pool.tick, now, named, getValues, trigger]);

  const priceError = (value: string) => {
    const asked = Number(value);
    if (!(asked > 0)) return "Enter a price greater than zero.";
    if (asked >= 1) return `A share is worth 1 ${symbol} at most, so the price has to be below 1.`;
    const test = plan(parseUnits("1", 18), asked);
    if (test && waits(test)) return true;
    if (named === undefined) return `To wait for a better price, go ${side === "buy" ? "below" : "above"} the price there is now.`;
    return side === "buy"
      ? `To wait for a better price, go down to ${formatWeight(roundTo4(named, side))} or less.`
      : `To wait for a better price, go up to ${formatWeight(roundTo4(named, side))} or more.`;
  };
  const tooMuch = (value: string) => {
    const parsed = safeParseUnits(value, 18);
    if (parsed <= 0n) return "Enter an amount greater than zero.";
    if (parsed < parseUnits(SMALLEST, 18)) return `The smallest order is ${SMALLEST} shares.`;
    if (!canTrade) return true;
    if (held === undefined)
      return balance.isError ? "Your balance could not be read. Reload the page and try again." : "Still reading your balance.";
    const pay = side === "sell" ? parsed : plan(parsed, Number(getValues("price")))?.pay;
    if (pay === undefined || pay <= held) return true;
    return side === "buy"
      ? `That costs ${formatCut(pay, 18)} ${symbol}. Your trade wallet holds ${formatCut(held, 18)}.`
      : `Your trade wallet holds ${formatCut(held, 18)} ${outcome.name} shares.`;
  };
  // A buy's most shares follow from its price. A hair less, for the pool rounds what it takes up.
  const most = held && (side === "sell" ? held : price > 0 && price < 1 ? (BigInt(Math.floor(1e9 / price)) * held) / 1_000_000_001n : undefined);

  return (
    <>
      <form
        id={formId}
        noValidate
        className="grid grid-cols-1 gap-3"
        onSubmit={handleSubmit(() => {
          if (!needs && shown && !isGone) setConfirming(shown);
        })}
      >
        <AmountInput
          label="Limit price"
          unit={symbol}
          placeholder="0.00"
          hint={errors.price ? undefined : `The price is ${formatWeight(now)} now.`}
          error={errors.price?.message}
          {...register("price", {
            required: "Enter a price.",
            validate: priceError,
            onChange: () => {
              if (getValues("amount")) void trigger("amount");
            },
          })}
        />
        <AmountInput
          label="Shares"
          unit="shares"
          placeholder="0.00"
          balance={held !== undefined ? formatCut(held, 18) : undefined}
          balanceUnit={side === "buy" ? symbol : undefined}
          balanceLoading={canTrade && balance.isLoading}
          onMax={most ? () => setValue("amount", formatUnits(most, 18), { shouldValidate: true }) : undefined}
          error={errors.amount?.message}
          {...register("amount", { required: "Enter an amount.", validate: tooMuch })}
        />
      </form>
      {isGone ? (
        <p className="dp-one-note" role="status">
          This outcome takes no limit orders right now: its pool has too little money in it. This looks again by itself.
        </p>
      ) : (
        <PriceMoved side={side} now={now} before={before} isUncompared={isUncompared} />
      )}
      {shown && <PlanFigures plan={shown} name={outcome.name} symbol={symbol} now={now} />}
      {needs ?? (
        <Button type="submit" form={formId} fullWidth disabled={!isValid || !shown || isGone}>
          Place limit order
        </Button>
      )}
      {confirming && account && tradeExecutor && (
        <LimitOrderConfirm
          chain={chain}
          plan={confirming}
          name={outcome.name}
          about={about}
          account={account}
          tradeExecutor={tradeExecutor}
          now={now}
          before={before}
          isUncompared={isUncompared}
          onDone={() => setValue("amount", "")}
          onClose={() => setConfirming(undefined)}
        />
      )}
    </>
  );
}

/** A small pool's price can jump for a moment, and an order placed by it would stay */
function PriceMoved({ side, now, before, isUncompared }: { side: Side; now: number; before?: number; isUncompared: boolean }) {
  if (before === undefined && !isUncompared) return null;
  return (
    <p className="text-body text-short" role="status">
      {before === undefined
        ? "The price could not be compared with what it was earlier today. Check your limit price before you place the order."
        : `The price ${side === "buy" ? "rose" : "fell"} to ${formatWeight(now)} from ${formatWeight(before)} within the last 6 hours. One trade can move a small pool for a moment, so check that your limit price is one you want.`}
    </p>
  );
}

function PlanFigures({ plan, name, symbol, now }: { plan: LimitPlan; name: string; symbol: string; now: number }) {
  const isBuy = plan.side === "buy";
  return (
    <dl className="space-y-1.5 rounded-lg bg-sunken p-4 text-body">
      <Figure label={isBuy ? "You pay" : "You sell"}>
        {formatCut(plan.pay, 18)} {isBuy ? symbol : `${name} shares`}
      </Figure>
      <Figure label="You receive">
        {formatCut(plan.get, 18)} {isBuy ? `${name} shares` : symbol}
      </Figure>
      {/* Pools take orders in steps of about 0.6%: this is the one at or just better than the price typed */}
      <Figure label="Order price">
        {formatWeight(plan.price)} {symbol}
      </Figure>
      <Figure label="Price now">
        {formatWeight(now)} {symbol}
      </Figure>
    </dl>
  );
}

function LimitOrderConfirm({
  chain, plan, name, about, account, tradeExecutor, now, before, isUncompared, onDone, onClose,
}: {
  chain: TradeChain;
  plan: LimitPlan;
  name: string;
  about: string;
  account: Address;
  tradeExecutor: Address;
  now: number;
  before?: number;
  isUncompared: boolean;
  onDone: () => void;
  onClose: () => void;
}) {
  const place = usePlaceOrder();
  const { symbol } = chain.collateral;
  const isBuy = plan.side === "buy";
  return (
    <TradeDialog
      title={isBuy ? `Buy ${name} at a limit` : `Sell ${name} at a limit`}
      about={about}
      verb="Place limit order"
      action={place}
      errorTitle="The order was not placed"
      canSend
      onSend={() => place.mutate({ account, tradeExecutor, chain, plan, name }, { onSuccess: onDone })}
      onClose={onClose}
      done={
        place.data && {
          title: "Order placed",
          hash: place.data.hash,
          note: "It is under Your limit orders, in the trade card. Once it has filled, withdraw it there.",
        }
      }
    >
      <PlanFigures plan={plan} name={name} symbol={symbol} now={now} />
      <PriceMoved side={plan.side} now={now} before={before} isUncompared={isUncompared} />
      <p className="text-body text-ink-3">
        It waits until the price {isBuy ? "falls" : "rises"} past {formatWeight(plan.price)}. Until then Seer&apos;s limit-order
        contract holds the {isBuy ? symbol : "shares"}, not your trade wallet. You can cancel it while it waits.
      </p>
    </TradeDialog>
  );
}
