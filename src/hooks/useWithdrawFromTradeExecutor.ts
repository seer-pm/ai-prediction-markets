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
import { Address, encodeFunctionData } from "viem";

interface WithdrawProps {
  account: Address;
  tradeExecutor: Address;
  tokens: Address[];
  amounts: bigint[];
}

async function withdrawFromTradeExecutor({
  account,
  tradeExecutor,
  tokens,
  amounts,
}: WithdrawProps) {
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
  const writePromise = writeContract(config, {
    account,
    address: tradeExecutor,
    abi: TradeExecutorAbi,
    functionName: "batchExecute",
    args: [calls],
    value: 0n,
  });

  const result = await toastifyTx(() => writePromise, {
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

export const useWithdrawFromTradeExecutor = (onSuccess?: () => unknown) => {
  return useMutation({
    // Not beside a trade: a CSV trade can go on with its window hidden, and counts on what the wallet holds
    mutationFn: withRunLock(withdrawFromTradeExecutor),
    onSuccess() {
      onSuccess?.();
      queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
      queryClient.invalidateQueries({ queryKey: ["useTokensBalances"] });
    },
  });
};
