import { OptimismAction } from "@/components/OptimismAction";
import { useHoldWallet } from "@/stores/walletHoldStore";
import { AmountInput, Button, Dialog, ErrorPanel, Panel, Switch, Tooltip } from "@/components/ui";
import { InfoIcon } from "@/components/ui/icons";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import {
  toastSubmitFailed,
  toastSubmitted,
  useSubmitPredictions,
  type LeaderboardSubmission,
} from "@/hooks/useSubmitPredictions";
import { useRecheckAmount } from "@/hooks/useRecheckAmount";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { DepositInterface } from "./DepositInterface";
import type { TxProgressState } from "@/hooks/useTxProgress";
import type { TxPhase } from "@/types";
import { cn } from "@/utils/cn";
import { collateral } from "@/utils/constants";
import { formatAmount, safeParseUnits } from "@/utils/format";
import { STRATEGY_PHASES, runStatus } from "@/utils/txPhases";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { formatUnits } from "viem";
import { RunLedger } from "./RunLedger";
import { isWalletStop } from "@/utils/walletGuard";

export interface PreflightStat {
  label: string;
  value: string;
  tone?: "long" | "short" | "neutral";
}

export interface StrategyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Counts computed from the loaded rows — what this run will actually do. */
  stats: PreflightStat[];
  /** The step-by-step explanation, moved behind a disclosure. */
  howItWorks: ReactNode;
  balance?: { value: bigint; decimals: number };
  balanceLoading?: boolean;
  /** Quote fetching, when the contest needs it before executing. */
  quotesLoading?: boolean;
  quotesProgress?: { step: number; of: number };
  quotesError?: unknown;
  balancesLoading?: boolean;
  /**
   * Whether the wallet already holds outcome tokens this run could trade with.
   * `false` makes the mint amount mandatory: with nothing to sell and nothing
   * to mint, the run has no input at all and dies on the first quote.
   * Leave undefined when the contest cannot tell.
   */
  hasPositions?: boolean;
  mutation: {
    isPending: boolean;
    isError: boolean;
    isSuccess: boolean;
    error: unknown;
    reset: () => void;
    progress: TxProgressState;
  };
  onSubmit: (amount: string) => void;
  /**
   * Called as the field changes, not on submit. Quotes depend on the amount,
   * so the owner has to see it while it is being typed — this dialog owns the
   * form, and without this the parent only learned the amount once it was too
   * late to price anything with it.
   */
  onAmountChange?: (amount: string) => void;
  /** Extra reason the run can't start, beyond the built-in ones. */
  blockedReason?: string;
  /**
   * The smallest mint at which every market the budget is split across gets a trade. Below it a
   * market's share falls under the quote minimum and the market is dropped; far enough below, every
   * market is, and the run finds nothing to trade. Shown in the hint, and a non-empty amount under
   * it is refused with "not enough to trade" before anything runs. An empty amount still trades held
   * tokens.
   *
   * Required, so a new contest has to work its minimum out (see `getZcashMinMint`,
   * `getOriginalityMinMint`). `undefined` only where there is none to give: nothing to trade yet,
   * or a finished contest that was never given one.
   */
  minAmount: { value: string; reason: string } | undefined;
  /**
   * The stages this contest's run actually walks through. Defaults to `STRATEGY_PHASES`.
   *
   * Overridden by a contest whose run skips stages the shared list assumes — an owner-signed
   * single-pass run never authorises a session key and never merges, and `RunLedger` would
   * otherwise tick those rows as done on success, reporting work that never happened.
   */
  phases?: TxPhase[];
  /**
   * The predictions this run acts on, in the form the leaderboard stores. When given, the dialog
   * offers the "Leaderboard submit" toggle and, with it on, signs and sends them alongside the run.
   * Omit on contests that take no submissions.
   */
  leaderboardSubmission?: LeaderboardSubmission;
  /** Said above the figures while a run can still be started (`OldPricesNotice`). */
  priceNotice?: ReactNode;
  /** Shown under "Strategy executed": what the run left out, when it left anything out. */
  runNotice?: ReactNode;
}

interface FormValues {
  amount: string;
}

const TONES = {
  long: "text-long",
  short: "text-short",
  neutral: "text-ink",
} as const;

/**
 * The strategy review dialog, shared by all four contests.
 *
 * Replaces a wall of nested prose with the numbers the run will act on, and a
 * ledger that shows the run happening rather than one line of overwritten
 * status text. The amount is optional throughout — you can trade purely from
 * tokens you already hold.
 */
export function StrategyDialog({
  open,
  onOpenChange,
  title,
  description,
  stats,
  howItWorks,
  balance,
  balanceLoading = false,
  quotesLoading = false,
  quotesProgress,
  quotesError,
  balancesLoading = false,
  hasPositions,
  mutation,
  onSubmit,
  onAmountChange,
  blockedReason,
  minAmount,
  phases = STRATEGY_PHASES,
  leaderboardSubmission,
  priceNotice,
  runNotice,
}: StrategyDialogProps) {
  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
    setValue,
    watch,
    trigger,
    getValues,
  } = useForm<FormValues>({ mode: "onChange", defaultValues: { amount: "" } });
  useRecheckAmount({ getValues, trigger }, balance?.value);

  const amount = watch("amount");
  useEffect(() => {
    onAmountChange?.(amount);
  }, [amount, onAmountChange]);

  const formId = useId();
  const { account, tradeExecutor } = useTradeWalletStatus();
  const [depositOpen, setDepositOpen] = useState(false);

  // One preference for every contest, remembered across visits. On unless turned off.
  const [submitToLeaderboard, setSubmitToLeaderboard] = useLocalStorage("leaderboard-submit", true);
  const { sign, send } = useSubmitPredictions();
  const [isSigning, setIsSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  // The wallet's network or account stopped the signature: said beside the button
  const [signStop, setSignStop] = useState<unknown>();
  const switchId = useId();

  /**
   * Sign first, then run. A declined signature stops the run rather than trading anyway: with the
   * toggle on, the user asked for both, and a trade they did not expect to go out alone would be
   * the worse surprise. The save itself is not awaited — see `useSubmitPredictions`.
   */
  const run = async (value: string) => {
    // The button's own stops. Enter submits without the button, so they are checked here as well.
    if (mutation.isPending || isSigning || disabledReason) return;
    setSignStop(undefined);
    if (leaderboardSubmission && submitToLeaderboard && leaderboardSubmission.legs.length > 0) {
      setSignError(null);
      setIsSigning(true);
      let stop: unknown;
      const signed = await sign(leaderboardSubmission).catch((error) => {
        stop = isWalletStop(error) ? error : undefined;
        return null;
      });
      setIsSigning(false);
      if (stop) return setSignStop(stop);
      if (!signed) {
        setSignError(
          "The leaderboard submission was not signed, so nothing ran. Sign it, or turn off Leaderboard submit to trade without it.",
        );
        return;
      }
      void send(signed).then(toastSubmitted, toastSubmitFailed);
    }
    onSubmit(value);
  };

  // Reset only on dismissal — the finished ledger has to survive the run.
  useEffect(() => {
    if (!open) {
      reset();
      setSignError(null);
      setSignStop(undefined);
      mutation.progress.reset();
      mutation.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset]);

  // The receipt stays until it is closed, also when the wallet is gone by then
  useHoldWallet(open && (mutation.isPending || mutation.isSuccess), true);
  const status = runStatus(mutation);
  // Balances still loading means we do not yet know, so hold the requirement back.
  const needsAmount = hasPositions === false && !balancesLoading;
  const amountRequiredMessage = `You hold no outcome tokens here, so enter the ${collateral.symbol} to mint with.`;
  const maxValue = balance ? formatUnits(balance.value, balance.decimals) : undefined;

  const disabledReason = (() => {
    if (mutation.isPending) return undefined;
    if (balancesLoading) return "Still reading your current balances.";
    if (quotesLoading) return "Still fetching quotes from the pools.";
    if (quotesError) return "Quotes could not be fetched — dismiss the error and reopen.";
    if (errors.amount) return errors.amount.message;
    if (needsAmount && !amount?.trim()) return amountRequiredMessage;
    return blockedReason;
  })();

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="md"
      dismissible={!mutation.isPending && !isSigning}
      footer={
        status === "succeeded" ? (
          <Button variant="primary" onClick={() => onOpenChange(false)} fullWidth>
            Done
          </Button>
        ) : (
          <>
            <Button
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending || isSigning}
              fullWidth
            >
              Cancel
            </Button>
            <OptimismAction
              busy={mutation.isPending || isSigning}
              error={signStop ?? mutation.error}
              form={formId}
            >
              <Button
                type="submit"
                form={formId}
                variant="primary"
                loading={mutation.isPending || isSigning}
                disabled={mutation.isPending || isSigning || !!disabledReason}
                disabledReason={disabledReason}
                fullWidth
              >
                Execute strategy
              </Button>
            </OptimismAction>
          </>
        )
      }
    >
      <div className="space-y-4">
        {mutation.isError && !isWalletStop(mutation.error) && (
          <ErrorPanel title="The run stopped" error={mutation.error} onDismiss={mutation.reset} />
        )}
        {!!quotesError && <ErrorPanel title="Quotes could not be fetched" error={quotesError} />}

        {status === "succeeded" && (
          <Panel tone="success" title="Strategy executed">
            Your positions now reflect the predictions you uploaded. Balances refresh in a moment.
          </Panel>
        )}
        {status === "succeeded" && runNotice}

        {(status === "idle" || status === "failed") && priceNotice}

        {status !== "idle" && (
          <RunLedger
            phases={phases}
            current={mutation.progress.current}
            completed={mutation.progress.completed}
            skipped={mutation.progress.skipped}
            receipts={mutation.progress.receipts}
            status={status}
          />
        )}

        {/* Preflight: what this run will do, in numbers */}
        {status !== "succeeded" && (
        <dl className="grid grid-cols-2 divide-x divide-y divide-rule overflow-hidden rounded-lg border border-rule sm:grid-cols-4 sm:divide-y-0">
          {stats.map((stat) => (
            <div key={stat.label} className="px-4 py-3">
              <dt className="text-label font-semibold text-ink-3">
                {stat.label}
              </dt>
              <dd className={cn("mt-1 font-mono text-title font-bold", TONES[stat.tone ?? "neutral"])}>
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
        )}

        {balancesLoading && status !== "succeeded" && (
          <Panel tone="working" title="Reading your current balances">
            Positions you already hold count towards the strategy.
          </Panel>
        )}

        {quotesLoading && status !== "succeeded" && (
          <Panel
            tone="working"
            title={
              quotesProgress && quotesProgress.of > 0
                ? `Pricing ${quotesProgress.step} of ${quotesProgress.of} markets`
                : "Pricing the markets"
            }
          >
            Quotes come from the pools one market at a time. This can take a minute on a large file.
          </Panel>
        )}

        {status !== "succeeded" && (
        <form id={formId} onSubmit={handleSubmit(({ amount }) => run(amount))} noValidate>
          <AmountInput
            label={`Mint new positions with${needsAmount ? "" : " (optional)"}`}
            unit={collateral.symbol}
            placeholder="0.00"
            disabled={mutation.isPending || balancesLoading}
            balance={
              balance
                ? formatAmount(Number(formatUnits(balance.value, balance.decimals)))
                : undefined
            }
            balanceLoading={balanceLoading}
            onMax={maxValue ? () => setValue("amount", maxValue, { shouldValidate: true }) : undefined}
            error={errors.amount?.message}
            hint={
              <>
                {needsAmount
                  ? "You hold no outcome tokens here, so the run has nothing to trade with until you fund it."
                  : "Leave empty to trade only with outcome tokens you already hold."}
                {minAmount && ` Minimum ${minAmount.value} ${collateral.symbol} — ${minAmount.reason}`}
                {account && tradeExecutor && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={() => setDepositOpen(true)}
                      className="cursor-pointer font-semibold text-primary underline underline-offset-2 hover:text-primary-hover"
                    >
                      Deposit more {collateral.symbol}
                    </button>
                  </>
                )}
              </>
            }
            {...register("amount", {
              validate: (value) => {
                if (!value) return needsAmount ? amountRequiredMessage : true;
                const parsed = safeParseUnits(value, balance?.decimals ?? 18);
                if (parsed <= 0n)
                  return needsAmount
                    ? "Enter a positive amount."
                    : "Enter a positive amount, or leave this empty.";
                if (parsed > (balance?.value ?? 0n)) {
                  const available = balance
                    ? formatAmount(Number(formatUnits(balance.value, balance.decimals)))
                    : "0.00";
                  return `That is more than the trade wallet's ${available} ${collateral.symbol}.`;
                }
                if (minAmount && parsed < safeParseUnits(minAmount.value, balance?.decimals ?? 18)) {
                  return `Not enough to trade. Enter at least ${minAmount.value} ${collateral.symbol}: ${minAmount.reason}`;
                }
                return true;
              },
            })}
          />
        </form>
        )}

        {leaderboardSubmission && status !== "succeeded" && (
          <div className="space-y-1.5">
            <Tooltip content="Submit your predictions to the leaderboard. They are not revealed before the market ends.">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-rule px-4 py-3">
                <label
                  htmlFor={switchId}
                  className="flex cursor-pointer items-center gap-1.5 text-body font-medium text-ink"
                >
                  Leaderboard submit
                  <InfoIcon className="text-ink-4" />
                </label>
                <Switch
                  id={switchId}
                  checked={submitToLeaderboard}
                  onCheckedChange={(checked) => {
                    setSubmitToLeaderboard(checked);
                    setSignError(null);
                  }}
                  disabled={mutation.isPending || isSigning}
                />
              </div>
            </Tooltip>
            {signError && <p className="text-body text-short">{signError}</p>}
          </div>
        )}

        <details className="group rounded-lg border border-rule bg-sunken">
          <summary className="cursor-pointer list-none px-4 py-3 text-body font-semibold text-ink marker:hidden">
            How this strategy works
            <span className="float-right text-ink-4 transition-transform group-open:rotate-90">
              ›
            </span>
          </summary>
          <div className="border-t border-rule px-4 py-4 text-body text-ink-2">{howItWorks}</div>
        </details>
      </div>
    </Dialog>

      {/* Running short mid-review shouldn't mean closing the dialog, topping up
          and starting over — this opens over it and returns you here. */}
      {account && tradeExecutor && (
        <DepositInterface
          open={depositOpen}
          onOpenChange={setDepositOpen}
          account={account}
          tradeExecutor={tradeExecutor}
        />
      )}
    </>
  );
}
