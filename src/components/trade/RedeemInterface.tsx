import { OptimismAction } from "@/components/OptimismAction";
import { Button, Dialog, EmptyState, ErrorPanel, Panel } from "@/components/ui";
import { useAiRedeemable } from "@/hooks/useAiRedeemable";
import { useRedeemToTradeExecutor } from "@/hooks/useRedeemToTradeExecutor";
import React from "react";
import { Address } from "viem";
import { isWalletStop } from "@/utils/walletGuard";

interface RedeemInterfaceProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: Address;
  tradeExecutor: Address;
}

export const RedeemInterface: React.FC<RedeemInterfaceProps> = ({
  open,
  onOpenChange,
  account,
  tradeExecutor,
}) => {
  const redeem = useRedeemToTradeExecutor(() => onOpenChange(false));

  // Same hook the banner uses, so what it decided to show and what this dialog says cannot
  // disagree. React Query dedupes the underlying reads.
  const { wrappedTokens, balances, isRedeemable, sumBalances, isLoading } =
    useAiRedeemable(tradeExecutor);
  const canRedeem = isRedeemable && sumBalances > 0n;

  // Nothing to say once the balances are in and there is something to redeem —
  // the header already framed the action. Skipping the body keeps the dialog
  // from showing an empty band between two rules.
  const isFailed = redeem.isError && !isWalletStop(redeem.error);
  const hasBody = isFailed || isLoading || !canRedeem;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Redeem settled positions"
      description="Pays out your Round 1 outcome tokens at their resolved value, into the trade wallet."
      size="sm"
      dismissible={!redeem.isPending}
      footer={
        !isLoading &&
        canRedeem && (
          <>
            <Button onClick={() => onOpenChange(false)} disabled={redeem.isPending} fullWidth>
              Cancel
            </Button>
            <OptimismAction busy={redeem.isPending} error={redeem.error}>
              <Button
                variant="primary"
                loading={redeem.isPending}
                disabled={redeem.isPending || !balances}
                onClick={() =>
                  balances &&
                  redeem.mutate({
                    account,
                    tokens: wrappedTokens,
                    amounts: balances,
                    tradeExecutor,
                  })
                }
                fullWidth
              >
                Redeem
              </Button>
            </OptimismAction>
          </>
        )
      }
    >
      {hasBody && (
        <div className="space-y-4">
          {isFailed && (
            <ErrorPanel
              title="The redemption stopped"
              error={redeem.error}
              onDismiss={redeem.reset}
            />
          )}

          {isLoading ? (
            <Panel tone="working" title="Checking whether this round can be redeemed">
              Reading the resolution status and your balances.
            </Panel>
          ) : !isRedeemable ? (
            <EmptyState
              title="Redemptions are not open yet"
              description="This round has to finish resolving before payouts can be claimed. Check back later."
            />
          ) : sumBalances === 0n ? (
            <EmptyState
              title="No settled positions to redeem"
              description="The trade wallet holds no Round 1 outcome tokens."
            />
          ) : null}
        </div>
      )}
    </Dialog>
  );
};
