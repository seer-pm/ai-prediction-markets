import { erc20Abi } from "@/abis/erc20Abi";
import { queryClient } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { noteSentBlock, toastifySendCallsTx, toastifyTx } from "@/lib/toastify";
import { collateral } from "@/utils/constants";
import { formatCut } from "@/utils/susdsPool";
import { writeContract } from "@/utils/onOptimism";
import { useMutation } from "@tanstack/react-query";
import { Address, encodeFunctionData } from "viem";
import { Execution } from "./useCheck7702Support";

interface DepositProps {
  account: Address;
  tradeExecutor: Address;
  tokens: Address[];
  amounts: bigint[];
  use7702: boolean;
}

const moved = (token: Address, amount: bigint) =>
  token.toLowerCase() === collateral.address.toLowerCase()
    ? `${formatCut(amount, collateral.decimals)} ${collateral.symbol} went from your wallet to the trade wallet.`
    : undefined;

/**
 * Moves tokens from the connected wallet into the trade wallet: one `transfer` per token, signed
 * by the user. A wallet that batches signs them through `toastifySendCallsTx`; any other
 * signs each one.
 *
 * Every transfer is sent. The non-batched path used to `return` inside its loop, so a deposit of
 * several tokens moved the first and reported success. The batched path built its calls and never
 * sent them.
 */
export async function depositToTradeExecutor({
  account,
  tradeExecutor,
  tokens,
  amounts,
  use7702,
}: DepositProps) {
  const calls: Execution[] = tokens.map((token, i) => ({
    to: token,
    value: 0n,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [tradeExecutor, amounts[i]],
    }),
  }));

  if (use7702) {
    const result = await toastifySendCallsTx(account, calls, config, {
      of: "deposit",
      txSent: { title: "Depositing tokens..." },
      txSuccess: { title: "Tokens deposited!" },
    });
    if (!result.status) {
      throw result.error;
    }
    // So a balance read that follows waits for a node that has seen these transfers.
    noteSentBlock(result.receipt);
    return result;
  }

  let last: Awaited<ReturnType<typeof toastifyTx>> | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const result = await toastifyTx(
      () =>
        writeContract("deposit")(config, {
          account,
          address: tokens[i],
          abi: erc20Abi,
          functionName: "transfer",
          args: [tradeExecutor, amounts[i]],
        }),
      {
        of: "deposit",
        txSent: {
          title: "Depositing token...",
          subtitle: tokens.length > 1 ? `${i + 1} of ${tokens.length}` : undefined,
        },
        txSuccess: { title: "Token deposited!", subtitle: moved(tokens[i], amounts[i]) },
      },
    );
    if (!result.status) {
      throw result.error;
    }
    noteSentBlock(result.receipt);
    last = result;
  }
  return last;
}

export const useDepositToTradeExecutor = (onSuccess?: () => unknown) => {
  return useMutation({
    mutationFn: (props: DepositProps) => depositToTradeExecutor(props),
    onSuccess() {
      onSuccess?.();
      queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
      queryClient.invalidateQueries({ queryKey: ["useTokensBalances"] });
    },
  });
};
