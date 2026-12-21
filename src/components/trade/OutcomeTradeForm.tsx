import { AmountInput, Button, SegmentedControl } from "@/components/ui";
import useDebounce from "@/hooks/useDebounce";
import { useLimitPool } from "@/hooks/useOrderBook";
import { useOutcomeQuote } from "@/hooks/useOutcomeTrade";
import { useRecheckAmount } from "@/hooks/useRecheckAmount";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { tradeChain, type TradeChain } from "@/lib/outcomeTrade/chains";
import type { Outcome, TradeMarket } from "@/lib/outcomeTrade/market";
import type { LimitPool } from "@/lib/outcomeTrade/orderBook";
import type { Side } from "@/lib/outcomeTrade/pools";
import { isQuote, type Order, type Refusal } from "@/lib/outcomeTrade/quote";
import { safeParseUnits } from "@/utils/format";
import { formatCut } from "@/utils/susdsPool";
import { lazy, Suspense, useId, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { formatUnits, parseUnits, type Address } from "viem";
import type { PickedOutcome } from "./OutcomeTrade";
import { OldWalletNotice } from "./OldWalletNotice";
import { OutcomeTradeConfirm } from "./OutcomeTradeConfirm";
import { QuoteFigures } from "./QuoteFigures";

// Only where limit orders can be placed
const LimitOrderForm = lazy(() => import("./LimitOrderForm"));

const SIDES = [
  { id: "buy", label: "Buy" },
  { id: "sell", label: "Sell" },
];
const KINDS = [
  { id: "market", label: "Market" },
  { id: "limit", label: "Limit" },
];

/** Below this the figures round to nothing */
const SMALLEST = "0.01";
const DECIMALS = 18;

/** What the steps above this box in the card still have to do before it can trade */
const stillNeeds = ({ isConnected, isCreated, isUseOldWallet, isCheckingExecutor }: ReturnType<typeof useTradeWalletStatus>) =>
  !isConnected
    ? "Connect your wallet first. The step is at the top of this card."
    : isUseOldWallet
      ? <OldWalletNotice />
      : isCheckingExecutor
        ? "Looking up your trade wallet…"
        : !isCreated
          ? "Create your trade wallet first. The step is at the top of this card."
          : undefined;

const refusalText = ({ refused, largest }: Refusal, side: Side, name: string, unit: string) => {
  const [verb, done] = side === "buy" ? ["pay", "bought"] : ["sell", "sold"];
  if (refused === "empty" || (largest !== undefined && largest < parseUnits(SMALLEST, DECIMALS)))
    return `${name} has no liquidity right now, so it can't be ${done}.`;
  return `There is not enough liquidity for this amount. ${
    largest === undefined ? "Try a smaller one." : `The most you can ${verb} now is ${formatCut(largest, DECIMALS)} ${unit}.`
  }`;
};

export default function OutcomeTradeForm({ picked, market }: { picked: PickedOutcome; market: TradeMarket }) {
  const chain = tradeChain(picked.seer.chainId)!;
  const wallet = useTradeWalletStatus();
  const { account, tradeExecutor, canTrade } = wallet;
  const [side, setSide] = useState<Side>("buy");
  const [index, setIndex] = useState(picked.seer.outcome ?? 0);
  const [kind, setKind] = useState("market");

  const outcome = market.outcomes.find((o) => o.index === index) ?? market.outcomes[0];
  const needs = stillNeeds(wallet);
  // Asked of the chain, so limit orders show up by themselves where a pool for them has been opened
  const { data: poolNow } = useLimitPool(chain, outcome.token);
  // A pool that runs dry must not take an open window, or what was typed, away with it
  const [last, setLast] = useState<{ token: Address; pool: LimitPool }>();
  if (poolNow && last?.pool !== poolNow) setLast({ token: outcome.token, pool: poolNow });
  const isGone = poolNow === null && kind === "limit" && last?.token === outcome.token;
  const limitPool = isGone ? last.pool : poolNow;
  const isLimit = kind === "limit" && !!limitPool;
  const about = picked.name;
  const shared = { chain, side, outcome, about, account, tradeExecutor, canTrade, needs: needs && <div className="dp-one-note">{needs}</div> };
  // Another side or outcome is another form: nothing typed for one carries over to the next
  const key = `${side}-${outcome.index}`;

  return (
    <div className="dp-one-form">
      <p className="dp-one-name" title={picked.name}>
        {picked.name}
      </p>
      <div className="dp-one-picks">
        <SegmentedControl size="sm" segments={SIDES} value={side} onChange={(id) => setSide(id as Side)} />
        {market.outcomes.length > 1 && (
          <SegmentedControl
            size="sm"
            segments={market.outcomes.map(({ index, name }) => ({ id: String(index), label: name }))}
            value={String(outcome.index)}
            onChange={(id) => setIndex(Number(id))}
          />
        )}
        {limitPool && <SegmentedControl size="sm" segments={KINDS} value={kind} onChange={setKind} />}
      </div>
      {isLimit ? (
        <Suspense fallback={<p className="dp-one-note" role="status">Loading…</p>}>
          <LimitOrderForm key={key} {...shared} pool={limitPool} isGone={isGone} />
        </Suspense>
      ) : (
        <MarketOrderForm key={key} {...shared} />
      )}
      <p className="dp-one-note">
        A later contest run can sell or add to what you buy here.
        {limitPool === null && " Limit orders aren't available for this contest yet."}
      </p>
    </div>
  );
}

interface MarketProps {
  chain: TradeChain;
  side: Side;
  outcome: Outcome;
  about: string;
  account?: Address;
  tradeExecutor?: Address;
  canTrade: boolean;
  /** What the card's own steps still have to do first, in the button's place */
  needs?: ReactNode;
}

/** Buy or sell now, at the price the pools give */
function MarketOrderForm({ chain, side, outcome, about, account, tradeExecutor, canTrade, needs }: MarketProps) {
  const [confirming, setConfirming] = useState<Order>();
  const formId = useId();
  const { symbol, address: collateral } = chain.collateral;
  const unit = side === "buy" ? symbol : "shares";

  const {
    register,
    handleSubmit,
    formState: { errors, isValid },
    watch,
    setValue,
    reset,
    trigger,
    getValues,
  } = useForm<{ amount: string }>({ mode: "onChange", defaultValues: { amount: "" } });

  const balance = useTokenBalance({
    address: canTrade ? tradeExecutor : undefined,
    token: side === "buy" ? collateral : outcome.token,
  });
  const held = canTrade ? balance.data?.value : undefined;
  useRecheckAmount({ getValues, trigger }, held, balance.isError);

  const amountIn = safeParseUnits(watch("amount"), DECIMALS);
  const settled = useDebounce(amountIn, 300);
  const order = (amount: bigint): Order => ({ chain, side, token: outcome.token, collateral, amountIn: amount });
  const isEnough = amountIn >= parseUnits(SMALLEST, DECIMALS);
  const answer = useOutcomeQuote(isEnough && settled === amountIn ? order(settled) : undefined);

  return (
    <>
      <form
        id={formId}
        noValidate
        onSubmit={handleSubmit(() => {
          if (!needs && isQuote(answer.data)) setConfirming(order(amountIn));
        })}
      >
        <AmountInput
          label={side === "buy" ? "You pay" : "You sell"}
          unit={unit}
          placeholder="0.00"
          balance={held !== undefined ? formatCut(held, DECIMALS) : undefined}
          balanceLoading={canTrade && balance.isLoading}
          onMax={
            held ? () => setValue("amount", formatUnits(held, DECIMALS), { shouldValidate: true }) : undefined
          }
          error={errors.amount?.message}
          {...register("amount", {
            required: "Enter an amount.",
            validate: (value) => {
              const parsed = safeParseUnits(value, DECIMALS);
              if (parsed <= 0n) return "Enter an amount greater than zero.";
              if (parsed < parseUnits(SMALLEST, DECIMALS)) return `The smallest trade is ${SMALLEST} ${unit}.`;
              // Without a trade wallet there is no balance to hold it against, and the price can still be seen
              if (!canTrade) return true;
              if (held === undefined)
                return balance.isError
                  ? "Your balance could not be read. Reload the page and try again."
                  : "Still reading your balance.";
              if (parsed > held)
                return side === "buy"
                  ? `Your trade wallet holds ${formatCut(held, DECIMALS)} ${symbol}.`
                  : `Your trade wallet holds ${formatCut(held, DECIMALS)} ${outcome.name} shares.`;
              return true;
            },
          })}
        />
      </form>

      {isEnough &&
        (isQuote(answer.data) && settled === amountIn ? (
          <QuoteFigures quote={answer.data} name={outcome.name} />
        ) : answer.data && settled === amountIn ? (
          <p className="dp-one-note" role="status">
            {refusalText(answer.data as Refusal, side, outcome.name, unit)}
          </p>
        ) : (
          <p className="dp-one-note" role="status">
            {answer.isError ? "The price could not be read. This tries again by itself." : "Checking the price…"}
          </p>
        ))}

      {needs ?? (
        <Button type="submit" form={formId} fullWidth disabled={!isValid || !isQuote(answer.data)}>
          {side === "buy" ? `Buy ${outcome.name}` : `Sell ${outcome.name}`}
        </Button>
      )}

      {confirming && account && tradeExecutor && (
        <OutcomeTradeConfirm
          order={confirming}
          name={outcome.name}
          about={about}
          account={account}
          tradeExecutor={tradeExecutor}
          onDone={() => reset()}
          onClose={() => setConfirming(undefined)}
        />
      )}
    </>
  );
}
