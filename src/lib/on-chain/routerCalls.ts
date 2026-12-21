import { erc20Abi } from "@/abis/erc20Abi";
import { RouterAbi } from "@/abis/RouterAbi";
import type { Execution } from "@/hooks/useCheck7702Support";
import { collateral } from "@/utils/constants";
import { encodeFunctionData, type Address } from "viem";

/**
 * Seer router calls: split, merge and redeem, each with its exact approval first. Plain data, so
 * the website's hooks and the command-line script (`agent/`) build the same ones. `collateralToken`
 * is the market's own when a caller has one; it defaults to this site's sUSDS.
 */

export function splitFromRouter(
  router: Address,
  amount: bigint,
  marketId: Address,
  token: Address,
  collateralToken: Address = collateral.address,
): Execution[] {
  return [
    {
      to: token,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [router, amount],
      }),
    },
    {
      to: router,
      value: 0n,
      data: encodeFunctionData({
        abi: RouterAbi,
        functionName: "splitPosition",
        args: [collateralToken, marketId, amount],
      }),
    },
  ];
}

export function mergeFromRouter(
  router: Address,
  amount: bigint,
  marketId: Address,
  tokens: Address[],
  collateralToken: Address = collateral.address,
): Execution[] {
  return [
    ...tokens.map((token) => {
      return {
        to: token,
        value: 0n,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: "approve",
          args: [router, amount],
        }),
      };
    }),
    {
      to: router,
      value: 0n,
      data: encodeFunctionData({
        abi: RouterAbi,
        functionName: "mergePositions",
        args: [collateralToken, marketId, amount],
      }),
    },
  ];
}

export function redeemFromRouter(
  router: Address,
  collateralToken: Address,
  marketId: Address,
  tokens: Address[],
  outcomeIndexes: bigint[],
  amounts: bigint[],
): Execution[] {
  return [
    ...tokens.map((token, i) => ({
      to: token,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [router, amounts[i]],
      }),
    })),
    {
      to: router,
      value: 0n,
      data: encodeFunctionData({
        abi: RouterAbi,
        functionName: "redeemPositions",
        args: [collateralToken, marketId, outcomeIndexes, amounts],
      }),
    },
  ];
}
