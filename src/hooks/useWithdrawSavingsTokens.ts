import { erc20Abi } from "@/abis/erc20Abi";
import { queryClient } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { toastifySendCallsTx, toastifyTx } from "@/lib/toastify";
import { CHAIN_ID, collateral, PSM3_ADDRESSES } from "@/utils/constants";
import { writeContract } from "@/utils/onOptimism";
import { withNote } from "@/utils/walletGuard";
import { useMutation } from "@tanstack/react-query";
import { Address, encodeFunctionData } from "viem";
import { Execution } from "./useCheck7702Support";
import { PSM3Abi } from "@/abis/PSM3Abi";

interface WithdrawProps {
  account: Address;
  asset: Address;
  amount: bigint;
  convertAmount: bigint;
  convertToken: string;
  use7702: boolean;
}

async function withdrawAsset({
  account,
  asset,
  amount,
  convertAmount,
  use7702,
  convertToken,
}: WithdrawProps) {
  const calls: Execution[] = [];
  if (use7702) {
    calls.push({
      to: collateral.address,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [PSM3_ADDRESSES[CHAIN_ID], amount],
      }),
    });

    calls.push({
      to: PSM3_ADDRESSES[CHAIN_ID],
      value: 0n,
      data: encodeFunctionData({
        abi: PSM3Abi,
        functionName: "swapExactIn",
        args: [collateral.address, asset, amount, convertAmount, account, 0n],
      }),
    });
    const result = await toastifySendCallsTx(account, calls, config, {
      txSent: { title: "Converting to sUSDS..." },
      txSuccess: { title: "Tokens converted!" },
    });
    if (!result.status) {
      throw result.error;
    }
    return result;
  } else {
    const approveResult = await toastifyTx(
      () =>
        writeContract(config, {
          account,
          address: collateral.address,
          abi: erc20Abi,
          functionName: "approve",
          args: [PSM3_ADDRESSES[CHAIN_ID], amount],
        }),
      {
        txSent: { title: "Approving tokens..." },
        txSuccess: { title: "Tokens approved!" },
      },
    );
    if (!approveResult.status) {
      throw approveResult.error;
    }
    const result = await toastifyTx(
      () =>
        writeContract(config, {
          account,
          address: PSM3_ADDRESSES[CHAIN_ID],
          abi: PSM3Abi,
          functionName: "swapExactIn",
          args: [collateral.address, asset, amount, convertAmount, account, 0n],
        }),
      {
        txSent: { title: `Converting to ${convertToken}...` },
        txSuccess: { title: "Tokens converted!" },
      },
    );
    if (!result.status) {
      throw withNote(
        result.error,
        account,
        (owner) => `Nothing was converted: your tokens are still in the wallet ${owner}.`,
      );
    }
    return result;
  }
}

export const useWithdrawAsset = (onSuccess?: () => unknown) => {
  return useMutation({
    mutationFn: (props: WithdrawProps) => withdrawAsset(props),
    onSuccess() {
      onSuccess?.();
      queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
      queryClient.invalidateQueries({ queryKey: ["useTokensBalances"] });
      // The swap changed what the PSM3 holds; a second one must be gated on the new balance.
      queryClient.invalidateQueries({ queryKey: ["usePsm3AvailableOut"] });
    },
  });
};
