import { OptimismAction } from "@/components/OptimismAction";
import { useHoldWallet } from "@/stores/walletHoldStore";
import { LimitOrdersNotice } from "@/components/trade/LimitOrdersNotice";
import { Button, Dialog, EmptyState, Panel } from "@/components/ui";
import type { TxProgressState } from "@/hooks/useTxProgress";
import type { TxPhase } from "@/types";
import { SELL_ALL_PHASES, runStatus } from "@/utils/txPhases";
import React, { useEffect, type ReactNode } from "react";
import { errorKind } from "@/utils/errors";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { useUnreadBalances } from "@/hooks/useUnreadBalances";
import { UnreadHoldings } from "./UnreadHoldings";
import { RunLedger } from "./RunLedger";
import { RunStatus } from "./RunStatus";

export interface SellAllTokensInterfaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The dialog's name. */
  title?: string;
  description?: string;
  confirmLabel?: string;
  /** What the "Be careful" panel says before the run starts. */
  warning?: string;
  /** The stages the run walks through, when it is not a plain sell-all. */
  phases?: TxPhase[];
  isError: boolean;
  error: unknown;
  isPending: boolean;
  isSuccess?: boolean;
  progress: TxProgressState;
  reset: () => void;
  onSellAll: () => void;
  /** True while balances or table data is still loading */
  isLoading: boolean;
  /** True if there are tokens to sell */
  hasTokens: boolean;
  /** Shown once the run has gone through: what it left out, when it left anything out. */
  runNotice?: ReactNode;
}

export const SellAllTokensInterface: React.FC<SellAllTokensInterfaceProps> = ({
  open,
  onOpenChange,
  title = "Sell all positions",
  description = "Swaps every outcome token you hold in this contest back to sUSDS.",
  confirmLabel = "Sell everything",
  warning = "If you sell everything at once, you push the prices down yourself, and you can get much less than you expect. Be careful.",
  phases = SELL_ALL_PHASES,
  isError,
  error,
  isPending,
  isSuccess = false,
  progress,
  reset,
  onSellAll,
  isLoading,
  hasTokens,
  runNotice,
}) => {
  // The receipt stays until it is closed, also when the wallet is gone by then
  useHoldWallet(open && (isPending || isSuccess), true);
  const status = runStatus({ isPending, isSuccess, isError });
  const { tradeExecutor } = useTradeWalletStatus();
  const { isUnread: isUnreadHoldings, readAgain } = useUnreadBalances(tradeExecutor);

  // Clear the run on dismissal, so reopening starts from a clean slate rather
  // than the previous receipt.
  useEffect(() => {
    if (!open) {
      progress.reset();
      reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      dismissible={!isPending}
      status={<RunStatus status={status} phases={phases} progress={progress} error={error} title="The sell run stopped" onDismiss={reset} />}
      footer={
        status === "succeeded" ? (
          <Button variant="primary" onClick={() => onOpenChange(false)} fullWidth>
            Done
          </Button>
        ) : (
          !isLoading &&
          hasTokens && (
          <>
            <Button onClick={() => onOpenChange(false)} disabled={isPending} fullWidth>
              Cancel
            </Button>
            <OptimismAction busy={isPending} error={error}>
              <Button
                variant="primary"
                onClick={onSellAll}
                loading={isPending}
                disabled={isPending}
                fullWidth
              >
                {confirmLabel}
              </Button>
            </OptimismAction>
          </>
          )
        )
      }
    >
      <div className="space-y-4">
        <LimitOrdersNotice what="sold" />
        {status === "succeeded" && runNotice}

        {status !== "idle" && (
          <RunLedger
            phases={phases}
            current={progress.current}
            completed={progress.completed}
            skipped={progress.skipped}
            receipts={progress.receipts}
            status={status}
            isStopped={isError && errorKind(error) === "stopped"}
          />
        )}

        {isLoading ? (
          <Panel tone="working" title="Reading your balances">
            Checking which outcome tokens the trade wallet holds.
          </Panel>
        ) : !hasTokens && isUnreadHoldings && status === "idle" ? (
            <UnreadHoldings onRetry={readAgain} />
          ) : !hasTokens ? (
          <EmptyState
            title="Nothing to sell"
            description="The trade wallet holds no outcome tokens for this contest."
          />
        ) : (
          status === "idle" && (
            <Panel tone="warn" title="Be careful">
              {warning}
            </Panel>
          )
        )}
      </div>
    </Dialog>
  );
};
