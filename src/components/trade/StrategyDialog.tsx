import { OptimismAction } from "@/components/OptimismAction";
import { SubmitPredictionsButton } from "@/components/predictions/SubmitPredictionsButton";
import { ReadinessRail } from "@/components/ReadinessRail";
import { useHoldWallet } from "@/stores/walletHoldStore";
import { AmountInput, Button, Dialog, ErrorPanel, Panel, StateBox, Switch, Tooltip, Wait, Spin } from "@/components/ui";
import { InfoIcon } from "@/components/ui/icons";
import type { CsvTradeWindow } from "@/hooks/useCsvTrade";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import {
  toastSubmitFailed,
  toastSubmitted,
  useSubmitPredictions,
  type LeaderboardSubmission,
} from "@/hooks/useSubmitPredictions";
import { useRecheckAmount } from "@/hooks/useRecheckAmount";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { useUnreadBalances } from "@/hooks/useUnreadBalances";
import { errorKind } from "@/utils/errors";
import { DepositInterface } from "./DepositInterface";
import type { TxProgressState } from "@/hooks/useTxProgress";
import type { TxPhase } from "@/types";
import { cn } from "@/utils/cn";
import { collateral } from "@/utils/constants";
import { loadedFileName } from "@/utils/readPredictions";
import { formatAmount, safeParseUnits } from "@/utils/format";
import { STRATEGY_PHASES, runStatus } from "@/utils/txPhases";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { formatUnits } from "viem";
import { RunLedger } from "./RunLedger";
import { RunStatus } from "./RunStatus";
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
  /**
   * An open contest's "Trade with CSV" window: loading the file is its first step, this run its second.
   * It opens without a wallet, and may be put away during a run, which the page's button then says.
   */
  csv?: CsvTradeWindow & { storageKey: string; filePanel: ReactNode; /** The loaded file's */ rows: unknown[] };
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

const isSameFile = (a: unknown[] | undefined, b: unknown[] | undefined) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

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
  csv,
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
    clearErrors,
  } = useForm<FormValues>({ mode: "onChange", defaultValues: { amount: "" } });

  const amount = watch("amount");
  useEffect(() => {
    onAmountChange?.(amount);
  }, [amount, onAmountChange]);

  const formId = useId();
  const { account, tradeExecutor, canTrade, isCheckingExecutor, isBalanceUnread, readBalance } =
    useTradeWalletStatus();
  useRecheckAmount({ getValues, trigger }, balance?.value, isBalanceUnread);
  const [depositOpen, setDepositOpen] = useState(false);

  // One preference for every contest, remembered across visits. On unless turned off.
  const [submitToLeaderboard, setSubmitToLeaderboard] = useLocalStorage("leaderboard-submit", true);
  const { sign, send } = useSubmitPredictions();
  const [isSigning, setIsSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  // The wallet's network or account stopped the signature: said beside the button
  const [signStop, setSignStop] = useState<unknown>();
  const switchId = useId();
  // A file can come in from the Run page or another tab at any time. What is traded is the one named here at
  // the press, so when it changed since then, the reader has to see the new one and press again.
  const forgetAmount = () => {
    setValue("amount", "");
    clearErrors("amount");
  };
  const rows = csv?.rows;
  const rowsNow = useRef(rows);
  useEffect(() => void (rowsNow.current = rows), [rows]);
  /** What the last run was started with */
  const [ranWith, setRanWith] = useState<unknown[]>();
  const isOtherFile = !!csv && mutation.isError && !!ranWith && !isSameFile(ranWith, rows);
  useEffect(() => {
    if (isOtherFile) forgetAmount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOtherFile, rows]);

  /**
   * Sign first, then run. A declined signature stops the run rather than trading anyway: with the
   * toggle on, the user asked for both, and a trade they did not expect to go out alone would be
   * the worse surprise. The save itself is not awaited — see `useSubmitPredictions`.
   */
  const run = async (value: string) => {
    // The button's own stops. Enter submits without the button, so they are checked here as well.
    if (mutation.isPending || isSigning || disabledReason || needsWallet) return;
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
      const isChanged = !isSameFile(rows, rowsNow.current);
      if (isChanged) forgetAmount();
      if (stop) return setSignStop(stop);
      if (!signed) {
        setSignError(
          "You did not sign the leaderboard submission. Your money is still in your trade wallet. Press the button to try again, or turn off Leaderboard submit to trade without it.",
        );
        return;
      }
      if (isChanged) {
        setSignError(
          "Another file was loaded while your wallet was asking, so nothing ran and nothing was submitted. Check the file above, enter the amount and execute again.",
        );
        return;
      }
      void send(signed).then(toastSubmitted, toastSubmitFailed);
    }
    setRanWith(rows);
    onSubmit(value);
  };

  // Reset only on dismissal — the finished ledger has to survive the run. One put away while it goes on
  // is not over: what became of it is there when the window is opened again.
  useEffect(() => {
    if (!open && !mutation.isPending) {
      reset();
      setSignError(null);
      setSignStop(undefined);
      mutation.progress.reset();
      mutation.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset]);

  // The receipt stays until it is closed, also when the wallet is gone by then. One that waits behind a closed
  // window holds on to nothing: the page follows the wallet to another account
  useHoldWallet(mutation.isPending || (mutation.isSuccess && open), true);
  const status = runStatus(mutation);
  const onRun = csv?.onRun;
  useEffect(() => onRun?.(status), [onRun, status]);
  const isOnFile = csv?.step === "file";
  const canPutAway = !!csv && mutation.isPending;
  // The two steps a run can't start without, asked for only here: the file is read without a wallet
  const needsWallet = !!csv && status === "idle" && !canTrade;
  // Balances still loading means we do not yet know, so hold the requirement back.
  const needsAmount = hasPositions === false && !balancesLoading;
  const { isUnread: isUnreadHoldings } = useUnreadBalances(tradeExecutor);
  const amountRequiredMessage = isUnreadHoldings
    ? `The outcome tokens you hold could not be read. Enter the ${collateral.symbol} to mint with, or reload the page.`
    : `You hold no outcome tokens here, so enter the ${collateral.symbol} to mint with.`;
  const maxValue = balance ? formatUnits(balance.value, balance.decimals) : undefined;

  const disabledReason = (() => {
    if (mutation.isPending) return undefined;
    if (balancesLoading) return "Still reading your current balances.";
    if (quotesLoading) return "Still fetching quotes from the pools.";
    if (quotesError) return "The prices could not be read. Close this window and open it again.";
    if (errors.amount) return errors.amount.message;
    if (needsAmount && !amount?.trim()) return amountRequiredMessage;
    return blockedReason;
  })();

  return (
    <>
    <Dialog
      open={open && !(csv && depositOpen)}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="md"
      dismissible={(!mutation.isPending || canPutAway) && !isSigning}
      staysOpen={canPutAway}
      status={
        signError ? (
          <StateBox follow kind="stopped" title="Nothing ran">
            {signError}
          </StateBox>
        ) : (
          <RunStatus
            status={status}
            phases={phases}
            progress={mutation.progress}
            error={mutation.error}
            title="The run stopped"
            isSigning={isSigning}
            onDismiss={mutation.reset}
          />
        )
      }
      footer={
        isOnFile || needsWallet ? (
          <>
            <Button onClick={() => onOpenChange(false)} fullWidth>
              Close
            </Button>
            {isOnFile && csv.loadedCount > 0 && (
              <Button variant="primary" onClick={csv.toTrade} fullWidth>
                Continue
              </Button>
            )}
          </>
        ) : status === "succeeded" ? (
          <Button variant="primary" onClick={() => onOpenChange(false)} fullWidth>
            Done
          </Button>
        ) : (
          <>
            <Button
              onClick={() => onOpenChange(false)}
              disabled={(mutation.isPending && !canPutAway) || isSigning}
              fullWidth
            >
              {canPutAway ? "Hide" : "Cancel"}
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
      {csv && status === "idle" && (
        <ol className="dp-two" aria-label="Steps">
          {["Your file", "Submit or trade"].map((label, i) => (
            <li key={label} aria-current={isOnFile === (i === 0) ? "step" : undefined}>
              <span className="ft-step-n" aria-hidden>{i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
      )}
      {isOnFile ? csv.filePanel : (
      <div className="space-y-4">
        {csv && (status === "idle" || status === "failed") && (
          <div className="dp-file-row">
            <p>
              <b>{loadedFileName(csv.storageKey)}</b>
              {csv.loadedCount} {csv.loadedCount === 1 ? "prediction" : "predictions"} loaded
            </p>
            {status === "idle" && (
              <Button size="sm" onClick={csv.toFile} disabled={isSigning}>
                Change file
              </Button>
            )}
          </div>
        )}
        {isOtherFile && (
          <p className="dp-one-note" role="status">
            This is not the file that the stopped run traded. Check it and enter the amount again.
          </p>
        )}
        {canPutAway && (
          <p className="text-body text-ink-3">
            You can hide this window: the trades go on, and the button at the top of the page brings it back.
          </p>
        )}
        {!!quotesError && <ErrorPanel title="Quotes could not be fetched" error={quotesError} />}

        {status === "succeeded" && (
          <Panel tone="success" title="Strategy executed">
            This run&apos;s trades are on chain. Balances refresh in a moment.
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
            isStopped={mutation.isError && errorKind(mutation.error) === "stopped"}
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

        {csv && status === "idle" && blockedReason && (
          <p className="dp-one-note" role="status">
            {blockedReason.endsWith("…") && <Spin />} {blockedReason}
          </p>
        )}

        {needsWallet && (isCheckingExecutor
          ? <p className="dp-one-note"><Wait>Looking up your trade wallet…</Wait></p>
          : <ReadinessRail variant="card" />)}

        {status !== "succeeded" && !needsWallet && (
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
            onReadBalance={isBalanceUnread ? readBalance : undefined}
            onMax={maxValue ? () => setValue("amount", maxValue, { shouldValidate: true }) : undefined}
            error={errors.amount?.message}
            hint={
              <>
                {needsAmount
                  ? isUnreadHoldings
                    ? "The outcome tokens you hold could not be read, so the run needs an amount."
                    : "You hold no outcome tokens here, so the run has nothing to trade with until you fund it."
                  : "Leave empty to trade only with outcome tokens you already hold."}
                {minAmount && ` Minimum ${minAmount.value} ${collateral.symbol}: ${minAmount.reason}`}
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
                if (!balance)
                  return isBalanceUnread
                    ? "Your balance could not be read. Press Try again above."
                    : "Still reading your balance.";
                if (parsed > balance.value) {
                  const available = formatAmount(Number(formatUnits(balance.value, balance.decimals)));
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

        {leaderboardSubmission && status !== "succeeded" && !needsWallet && (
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
          </div>
        )}

        {csv && leaderboardSubmission && status === "idle" && !isSigning && (
          <div className="dp-file-row">
            <p>
              <b>Only want a Score?</b>
              Send your predictions to the leaderboard without trading.
            </p>
            <SubmitPredictionsButton submission={leaderboardSubmission} hasPredictions={csv.loadedCount > 0} />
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
      )}
    </Dialog>

      {/* Running short mid-review shouldn't mean topping up and starting over: closing this brings the
          dialog back as it was. */}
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
