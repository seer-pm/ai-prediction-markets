import { erc20Abi } from "@/abis/erc20Abi";
import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { queryClient } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { withRunLock } from "@/lib/on-chain/sessionKey";
import { toastifyTx } from "@/lib/toastify";
import { collateral } from "@/utils/constants";
import { formatCut } from "@/utils/susdsPool";
import { netMoves } from "@/utils/txReceipt";
import { writeContract } from "@/utils/onOptimism";
import { useMutation } from "@tanstack/react-query";
import { watchAccount } from "@wagmi/core";
import { Address, encodeFunctionData } from "viem";

interface WithdrawProps {
  account: Address;
  tradeExecutor: Address;
  tokens: Address[];
  amounts: bigint[];
}

/** Asks the wallet for the withdrawal: answered with its hash once it is sent */
function askWithdrawal({ account, tradeExecutor, tokens, amounts }: WithdrawProps) {
  const calls = tokens.map((token, index) => {
    return {
      to: token,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [account, amounts[index]],
      }),
    };
  });
  return writeContract("withdraw")(config, {
    account,
    address: tradeExecutor,
    abi: TradeExecutorAbi,
    functionName: "batchExecute",
    args: [calls],
    value: 0n,
  });
}

async function followWithdrawal(asked: Promise<`0x${string}`>, account: Address) {
  const result = await toastifyTx(() => asked, {
    of: "withdraw",
    txSent: { title: "Withdrawing token..." },
    txSuccess: {
      title: "Token withdrawn!",
      subtitle: (receipt) => {
        const got = netMoves([receipt], account).get(collateral.address.toLowerCase());
        return got ? `${formatCut(got, collateral.decimals)} ${collateral.symbol} went from the trade wallet to your wallet.` : "";
      },
    },
  });
  if (!result.status) {
    throw result.error;
  }
  return result;
}

/** Settles when the wallet drops out before it answered. It can't answer any more then (`useCanLeave`). */
const walletGone = (asked: Promise<unknown>) =>
  new Promise<void>((resolve) => {
    const stop = watchAccount(config, {
      onChange: ({ status }) => {
        if (status !== "disconnected") return;
        stop();
        resolve();
      },
    });
    asked.then(stop, stop);
  });

/**
 * Not beside a trade: a CSV trade can go on with its window hidden, and counts on what the wallet holds.
 * The lock is let go when the wallet drops out with nothing sent, or a wallet that never answered would keep
 * every withdrawal and trade after it waiting until the page is reloaded.
 */
const withdrawFromTradeExecutor = (props: WithdrawProps) =>
  new Promise<Awaited<ReturnType<typeof followWithdrawal>>>((resolve, reject) => {
    withRunLock(() => {
      const asked = askWithdrawal(props);
      const done = followWithdrawal(asked, props.account);
      done.then(resolve, reject);
      return Promise.race([done, walletGone(asked)]);
    })().catch(reject);
  });

export const useWithdrawFromTradeExecutor = (onSuccess?: () => unknown) => {
  return useMutation({
    mutationFn: withdrawFromTradeExecutor,
    onSuccess() {
      onSuccess?.();
      queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
      queryClient.invalidateQueries({ queryKey: ["useTokensBalances"] });
    },
  });
};
