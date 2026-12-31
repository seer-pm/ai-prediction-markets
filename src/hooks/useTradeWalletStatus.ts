import { collateral } from "@/utils/constants";
import { useWalletAccount } from "@/stores/walletHoldStore";
import { useWalletStore } from "@/stores/walletStore";
import { useAccount } from "wagmi";
import { useCheckTradeExecutorCreated } from "./useCheckTradeExecutorCreated";
import { useTokenBalance } from "./useTokenBalance";

export type ReadinessStep = "connect" | "create" | "fund" | "ready";

/**
 * Single source of truth for "can this account trade yet".
 *
 * Every tab used to inline `checkTradeExecutorResult?.isCreated && !isUseOldWallet`
 * as a render guard, so the trade actions simply vanished with no explanation
 * when any part of it was false. The readiness rail and the header wallet menu
 * both read this instead.
 */
export function useTradeWalletStatus() {
  const { isConnected, isConnecting } = useAccount();
  const account = useWalletAccount();
  const isUseOldWallet = useWalletStore((s) => s.isUseOldWallet);

  const {
    data: executor,
    isLoading: isCheckingExecutor,
    isError: isExecutorError,
    refetch: lookAgain,
  } = useCheckTradeExecutorCreated(account);
  const tradeExecutor = executor?.predictedAddress;
  const isCreated = !!executor?.isCreated;

  const {
    data: balanceData,
    isLoading: isBalanceLoading,
    isError: isBalanceError,
    refetch: readBalance,
  } = useTokenBalance({
    address: isCreated ? tradeExecutor : undefined,
    token: collateral.address,
  });

  const balance = balanceData?.value ?? 0n;
  const isFunded = balance > 0n;

  // While a check is still in flight we don't know which step is current, so
  // stay on "ready" — otherwise a funded wallet flashes "Add sUSDS" on every
  // page load before its balance arrives.
  const isResolving = isConnected && (isCheckingExecutor || (isCreated && isBalanceLoading));

  // A read that failed is no answer: neither "create one" nor "it is empty" may follow from it
  const isExecutorUnread = isExecutorError && !executor;
  const isBalanceUnread = isBalanceError && !balanceData;

  const step: ReadinessStep = !isConnected
    ? "connect"
    : isResolving || isExecutorUnread
      ? "ready"
      : !isCreated
        ? "create"
        : !isFunded && !isBalanceUnread
          ? "fund"
          : "ready";

  return {
    account,
    isConnected,
    isConnecting,
    tradeExecutor,
    isCreated,
    /** Looked up and not there; a lookup that failed leaves this false */
    hasNoTradeWallet: executor?.isCreated === false,
    isCheckingExecutor,
    isExecutorUnread,
    lookAgain,
    isBalanceUnread,
    readBalance,
    balance,
    balanceData,
    isBalanceLoading,
    isFunded,
    isUseOldWallet,
    step,
    /** Trading is only possible on a funded, non-deprecated wallet. */
    canTrade: isCreated && !isUseOldWallet,
  };
}
