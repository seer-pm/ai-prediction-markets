import { Button, Unread, Wait } from "@/components/ui";
import { useTradeWalletStatus } from "@/hooks/useTradeWalletStatus";
import { collateral } from "@/utils/constants";
import { formatTokenAmount } from "@/utils/format";
import { useState } from "react";
import { DepositInterface } from "./DepositInterface";
import { WithdrawInterface } from "./WithdrawInterface";

/** In the trade card, once the steps before a first trade are done: what there is to trade with, in and out */
export function CardWallet() {
  const { account, tradeExecutor, canTrade, step, balanceData, isBalanceUnread, readBalance } = useTradeWalletStatus();
  const [isDepositOpen, setIsDepositOpen] = useState(false);
  const [isWithdrawOpen, setIsWithdrawOpen] = useState(false);
  if (!canTrade || step !== "ready" || !account || !tradeExecutor) return null;
  const shared = { account, tradeExecutor };
  return (
    <div className="dp-file-row dp-card-wallet">
      <p>
        <b>Trade wallet</b>
        {balanceData ? (
          `${formatTokenAmount(balanceData.value, collateral.decimals)} ${collateral.symbol}`
        ) : isBalanceUnread ? (
          <Unread onRetry={readBalance}>Could not read your balance.</Unread>
        ) : (
          <Wait>Reading your balance…</Wait>
        )}
      </p>
      <div className="dp-card-wallet-acts">
        <Button size="sm" onClick={() => setIsDepositOpen(true)}>
          Deposit
        </Button>
        <Button size="sm" onClick={() => setIsWithdrawOpen(true)}>
          Withdraw
        </Button>
      </div>
      <DepositInterface open={isDepositOpen} onOpenChange={setIsDepositOpen} {...shared} />
      <WithdrawInterface open={isWithdrawOpen} onOpenChange={setIsWithdrawOpen} {...shared} />
    </div>
  );
}
