import { OptimismAction } from "@/components/OptimismAction";
import { TxStatus } from "@/components/TxStatus";
import { againLabel } from "@/utils/againLabel";
import { AmountInput, Button, Dialog, Panel, TxLink, Wait } from "@/components/ui";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useCanLeave } from "@/hooks/useCanLeave";
import useDebounce from "@/hooks/useDebounce";
import { useRecheckAmount } from "@/hooks/useRecheckAmount";
import {
  useLargestSwap,
  useSusdsPool,
  useSusdsQuote,
  useSwapSusds,
  type SwapReceipt,
} from "@/hooks/useSusdsPool";
import { useTokenBalance } from "@/hooks/useTokenBalance";
import { formatAmount, safeParseUnits } from "@/utils/format";
import { SEER_TRADE_COLLATERAL_URL, superbridgeSusdsUrl } from "@/utils/susdsBridge";
import {
  fitsPool,
  formatCut,
  formatGap,
  poolStatus,
  SMALLEST_SWAP,
  tokensFor,
  type SwapDirection,
} from "@/utils/susdsPool";
import React, { useId, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { Address, formatUnits, parseUnits } from "viem";

const MODES = [
  { id: "buy", label: "Buy sUSDS" },
  { id: "sell", label: "Sell sUSDS" },
];

interface ConvertInterfaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: Address;
}

interface ConvertFormData {
  amount: string;
}

const Link = ({ href, children }: { href: string; children: ReactNode }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
  >
    {children}
  </a>
);

/** The way round the pool: any size, through Ethereum. */
const BridgeNote = ({ direction }: { direction: SwapDirection }) =>
  direction === "buy" ? (
    <>
      <Link href={superbridgeSusdsUrl("toOptimism")}>Bridge sUSDS in from Ethereum</Link>, which usually
      takes minutes. You can get it there on{" "}
      <Link href={SEER_TRADE_COLLATERAL_URL}>Seer&apos;s Trade Collateral page</Link>.
    </>
  ) : (
    <>
      <Link href={superbridgeSusdsUrl("toEthereum")}>Bridge sUSDS out to Ethereum</Link>, which takes about
      7 days.
    </>
  );

const Figure = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="text-ink-3">{label}</dt>
    <dd className="text-right font-mono text-ink">{children}</dd>
  </div>
);

/** Stays until the next swap or until the dialog closes: the toast alone is easily missed. */
const SwapDone = ({ swap }: { swap: SwapReceipt }) => {
  const { tokenIn, tokenOut } = tokensFor(swap.direction);
  return (
    <Panel tone="success" title="Converted">
      <div className="space-y-1.5">
        <dl className="space-y-1">
          <Figure label="You paid">
            {formatCut(swap.paid, tokenIn.decimals)} {tokenIn.symbol}
          </Figure>
          <Figure label="You received">
            {formatCut(swap.got, tokenOut.decimals)} {tokenOut.symbol}
          </Figure>
        </dl>
        <p>
          <TxLink hash={swap.hash} />
        </p>
      </div>
    </Panel>
  );
};

export const ConvertInterface: React.FC<ConvertInterfaceProps> = ({
  open,
  onOpenChange,
  account,
}) => {
  const [direction, setDirection] = useState<SwapDirection>("buy");
  const formId = useId();
  const { tokenIn, tokenOut } = tokensFor(direction);

  const {
    register,
    handleSubmit,
    formState: { errors, isValid },
    watch,
    setValue,
    trigger,
    getValues,
  } = useForm<ConvertFormData>({ mode: "onChange", defaultValues: { amount: "" } });

  const {
    data: balanceData,
    isLoading: isBalanceLoading,
    isError: isBalanceUnread,
    refetch: readBalance,
  } = useTokenBalance({
    address: account,
    token: tokenIn.address,
  });
  useRecheckAmount({ getValues, trigger }, balanceData?.value, isBalanceUnread);

  const pool = useSusdsPool(open);
  const status = pool.data && poolStatus(pool.data, direction);
  const isOpen = status === "open";

  const parsedAmount = safeParseUnits(watch("amount"), tokenIn.decimals);
  const settledAmount = useDebounce(parsedAmount, 300);
  const isQuotable = open && isOpen && isValid;
  const quoteQuery = useSusdsQuote(direction, settledAmount, isQuotable);
  // Only the quote for what is typed now: the amount or the side may have changed since it was asked
  const quote =
    isQuotable && quoteQuery.data?.direction === direction && quoteQuery.data.amountIn === parsedAmount
      ? quoteQuery.data
      : undefined;
  const isTooLarge = !!quote && !fitsPool(quote);
  const largest = useLargestSwap(direction, pool.data, isTooLarge);

  const swap = useSwapSusds(() => setValue("amount", ""));

  // The button's own stops. Enter submits without the button, so they are checked there as well.
  const isBlocked = swap.isPending || !quote || isTooLarge;

  const onSubmit = () => {
    if (isBlocked) return;
    swap.mutate({ account, quote });
  };

  const { canLeave, leave } = useCanLeave(swap.isPending, swap.reset);
  const close = leave((next) => {
    // What the last swap did is not news the next time it opens
    if (!next) swap.reset();
    onOpenChange(next);
  });

  const maxValue = balanceData ? formatUnits(balanceData.value, balanceData.decimals) : undefined;
  const limit = largest.data && largest.data > 0n ? largest.data : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title="Convert sUSDS"
      description="Every market here is paid in sUSDS. It earns the Sky savings rate while you hold it."
      size="sm"
      dismissible={canLeave}
      status={
        <TxStatus
          of="convert"
          isOneOfMany
          busy={swap.isPending}
          error={swap.isError && swap.error}
          title="Conversion failed"
          money="in your wallet"
          onDismiss={swap.reset}
        />
      }
      footer={
        <>
          <Button onClick={() => close(false)} disabled={!canLeave} fullWidth>
            Close
          </Button>
          {isOpen && (
            <OptimismAction busy={swap.isPending} error={swap.error} form={formId}>
              <Button
                type="submit"
                form={formId}
                variant="primary"
                loading={swap.isPending}
                disabled={isBlocked || !isValid}
                fullWidth
              >
                {againLabel(direction === "buy" ? "Buy sUSDS" : "Sell sUSDS", swap.error)}
              </Button>
            </OptimismAction>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <SegmentedControl
          segments={MODES}
          value={direction}
          onChange={(next) => {
            if (swap.isPending) return;
            swap.reset();
            setDirection(next as SwapDirection);
            setValue("amount", "", { shouldValidate: false });
          }}
        />

        {swap.isSuccess && <SwapDone swap={swap.data} />}

        {!status &&
          (pool.isError ? (
            <Panel tone="error" title="The pool could not be read">
              Check your connection. This tries again by itself.
            </Panel>
          ) : (
            <Panel tone="working" title="Checking the pool">
              This reads if the pool can swap sUSDS now.
            </Panel>
          ))}

        {status === "unavailable" && (
          <Panel title="Direct swaps are not available yet">
            Until then: <BridgeNote direction={direction} />
          </Panel>
        )}

        {status === "soldOut" && (
          <Panel title={`The pool has no ${tokenOut.symbol} left right now`}>
            Try again later, or: <BridgeNote direction={direction} />
          </Panel>
        )}

        {isOpen && (
          <>
            <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate>
              <AmountInput
                label="Amount"
                unit={tokenIn.symbol}
                placeholder="0.00"
                disabled={swap.isPending}
                balance={
                  balanceData
                    ? formatAmount(Number(formatUnits(balanceData.value, balanceData.decimals)))
                    : undefined
                }
                balanceLoading={isBalanceLoading}
                onReadBalance={isBalanceUnread ? readBalance : undefined}
                onMax={maxValue ? () => setValue("amount", maxValue, { shouldValidate: true }) : undefined}
                error={errors.amount?.message}
                {...register("amount", {
                  required: "Enter an amount.",
                  validate: (value) => {
                    const parsed = safeParseUnits(value, tokenIn.decimals);
                    if (parsed <= 0n) return "Enter an amount greater than zero.";
                    if (parsed < parseUnits(SMALLEST_SWAP, tokenIn.decimals))
                      return `The smallest swap is ${SMALLEST_SWAP} ${tokenIn.symbol}.`;
                    if (!balanceData)
                      return isBalanceUnread
                        ? "Your balance could not be read. Press Try again above."
                        : "Still reading your balance.";
                    if (parsed > balanceData.value) {
                      const available = formatAmount(Number(formatUnits(balanceData.value, balanceData.decimals)));
                      return `That is more than your ${available} ${tokenIn.symbol} balance.`;
                    }
                    return true;
                  },
                })}
              />
            </form>

            {isTooLarge ? (
              <>
                <Panel
                  tone="warn"
                  title={limit || largest.isPending ? "Too large for the pool right now" : "No fair price right now"}
                >
                  {limit ? (
                    <>
                      The largest amount that works now is{" "}
                      <button
                        type="button"
                        onClick={() =>
                          setValue("amount", formatUnits(limit, tokenIn.decimals), { shouldValidate: true })
                        }
                        className="cursor-pointer font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
                      >
                        {formatCut(limit, tokenIn.decimals)} {tokenIn.symbol}
                      </button>
                      .
                    </>
                  ) : largest.isPending ? (
                    <Wait>Finding the largest amount that works now…</Wait>
                  ) : largest.isError ? (
                    "Try a smaller amount."
                  ) : (
                    "Right now the pool's price is more than 1% worse than the sUSDS rate, even for small amounts. Try again later."
                  )}
                </Panel>
                {/* Only here: a smaller amount has no need of the bridge. Below the panel, so that in a short
                    window the buttons never cover the refusal itself. */}
                <p className="text-body text-ink-3">
                  {limit || largest.isPending || largest.isError ? "For larger amounts: " : "Until then: "}
                  <BridgeNote direction={direction} />
                </p>
              </>
            ) : quote ? (
              <dl className="space-y-1.5 rounded-lg bg-sunken p-4 text-body">
                <Figure label="You receive">
                  {formatCut(quote.out, tokenOut.decimals)} {tokenOut.symbol}
                </Figure>
                <Figure label="At least">
                  {formatCut(quote.minOut, tokenOut.decimals)} {tokenOut.symbol}
                </Figure>
                <Figure label="Price impact, fee included">{formatGap(quote.gap)}</Figure>
              </dl>
            ) : isQuotable && parsedAmount > 0n ? (
              <p className="text-body text-ink-3">
                {quoteQuery.isError && settledAmount === parsedAmount ? (
                  <span role="status">The rate could not be read. This tries again by itself.</span>
                ) : (
                  <Wait>Checking the current rate…</Wait>
                )}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
};
