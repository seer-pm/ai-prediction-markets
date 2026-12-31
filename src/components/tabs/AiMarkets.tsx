import { retryFailedReads } from "@/utils/retryReads";
import { balanceCell, mineRows, usePublishMine } from "@/components/contest/contestMine";
import { useContest } from "@/components/contest/contestState";
import { RedeemInterface } from "@/components/trade/RedeemInterface";
import { Button, Card, ErrorPanel, Unread, Wait } from "@/components/ui";
import { useUnreadBalances } from "@/hooks/useUnreadBalances";
import { useAiRedeemable } from "@/hooks/useAiRedeemable";
import { useProcessPredictions } from "@/hooks/useProcessPredictions";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { startTransition, useMemo, useState } from "react";
import { createPortal } from "react-dom";

export const AiMarkets = () => {
  const { data: tableData, error } = useProcessPredictions([]);
  const { account, tradeExecutor, isCreated } = useTradeWalletStatus();

  const [isRedeemDialogOpen, setIsRedeemDialogOpen] = useState(false);

  const { isRedeemable, availability: redeemState } = useAiRedeemable(tradeExecutor);
  const { isUnread, readAgain } = useUnreadBalances(tradeExecutor);
  const { rail } = useContest();

  // The ranking's line per repository: your balance, as the old table showed it (contest page only)
  const mine = useMemo(
    () =>
      mineRows(tableData, { account, hasPredictions: false }, (r) => r.repo, (r) => [
        balanceCell(r.balance, { account, hasPredictions: false }),
      ]),
    [tableData, account],
  );
  usePublishMine(mine);

  if (error) {
    return <ErrorPanel className="dp-tab-failed" title="Market data could not be loaded" error={error} onRetry={retryFailedReads} />;
  }

  // The copy used to promise payouts unconditionally, including to wallets holding nothing and
  // before the round had even resolved.
  const status =
    redeemState === "some"
      ? "This contest has settled — you can claim your payouts."
      : redeemState === "none"
        ? isRedeemable
          ? "This contest has settled. You hold nothing left to claim here."
          : "This contest is still resolving. Payouts open once it settles."
        : isUnread
          ? <Unread onRetry={readAgain}>Could not read whether you have payouts to claim.</Unread>
          : <Wait>Checking whether you have payouts to claim…</Wait>;
  const redeemButton = redeemState === "some" && (
    <Button size="sm" variant="success" onClick={() => startTransition(() => setIsRedeemDialogOpen(true))}>
      Redeem to sUSDS
    </Button>
  );

  return (
    <>
      {isCreated &&
        (rail ? (
          createPortal(
            <>
              <p className="if-trade-label">Your payout</p>
              <p className="dp-run-count">{status}</p>
              {redeemButton && <div className="dp-run-acts">{redeemButton}</div>}
            </>,
            rail,
          )
        ) : (
          <Card className="flex flex-col gap-3 !p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="px-1 text-data text-ink-3">{status}</p>
            <div className="flex flex-wrap items-center gap-2">{redeemButton}</div>
          </Card>
        ))}

      {account && tradeExecutor && (
        <>
          <RedeemInterface
            open={isRedeemDialogOpen}
            onOpenChange={setIsRedeemDialogOpen}
            account={account}
            tradeExecutor={tradeExecutor}
          />
        </>
      )}
    </>
  );
};
