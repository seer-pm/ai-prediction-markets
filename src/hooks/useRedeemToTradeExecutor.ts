import { erc20Abi } from "@/abis/erc20Abi";
import { RouterAbi } from "@/abis/RouterAbi";
import { TradeExecutorAbi } from "@/abis/TradeExecutorAbi";
import { queryClient } from "@/config/queryClient";
import { config } from "@/config/wagmi";
import { toastifyTx } from "@/lib/toastify";
import {
  AI_PREDICTION_MARKET_ID,
  CHAIN_ID,
  COLLATERAL_TOKENS,
  ROUTER_ADDRESSES,
} from "@/utils/constants";
import { writeContract } from "@/utils/onOptimism";
import { formatCut } from "@/utils/susdsPool";
import { netMoves } from "@/utils/txReceipt";
import { useMutation } from "@tanstack/react-query";
import { Address, encodeFunctionData } from "viem";
import { REDEEMABLE_SCAN_KEY } from "./useRedeemableScan";

interface RedeemProps {
  account: Address;
  tradeExecutor: Address;
  tokens: Address[];
  amounts: bigint[];
}

async function redeemToTradeExecutor({ account, tradeExecutor, tokens, amounts }: RedeemProps) {
  const collateral = COLLATERAL_TOKENS[CHAIN_ID].primary;
  const router = ROUTER_ADDRESSES[CHAIN_ID];
  const calls = tokens.map((token, index) => {
    return {
      to: token,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [router, amounts[index]],
      }),
    };
  });
  calls.push({
    to: router,
    data: encodeFunctionData({
      abi: RouterAbi,
      functionName: "redeemPositions",
      args: [
        collateral.address,
        AI_PREDICTION_MARKET_ID,
        tokens.map((_, index) => BigInt(index)),
        amounts,
      ],
    }),
  });
  const writePromise = writeContract("redeem")(config, {
    account,
    address: tradeExecutor,
    abi: TradeExecutorAbi,
    functionName: "batchExecute",
    args: [calls],
    value: 0n,
  });

  const result = await toastifyTx(() => writePromise, {
    of: "redeem",
    txSent: { title: "Redeeming tokens..." },
    txSuccess: {
      title: "Tokens redeemed!",
      subtitle: (receipt) => {
        const got = netMoves([receipt], tradeExecutor).get(collateral.address.toLowerCase());
        return got ? `The trade wallet received ${formatCut(got, collateral.decimals)} ${collateral.symbol}.` : "";
      },
    },
  });
  if (!result.status) {
    throw result.error;
  }
  return result;
}

export const useRedeemToTradeExecutor = (onSuccess?: () => unknown) => {
  return useMutation({
    mutationFn: (props: RedeemProps) => redeemToTradeExecutor(props),
    onSuccess() {
      onSuccess?.();
      queryClient.refetchQueries({ queryKey: ["useTokenBalance"] });
      // Refetch, not invalidate: the redeem CTA now hides itself on a zero balance, and a
      // lazily-invalidated cache would leave it on screen until the next mount.
      queryClient.refetchQueries({ queryKey: ["useTokensBalances"] });
      // The wallet board advertises this claim from a cached scan; without this it keeps
      // advertising one the user has just made.
      queryClient.refetchQueries({ queryKey: [REDEEMABLE_SCAN_KEY] });
    },
  });
};
