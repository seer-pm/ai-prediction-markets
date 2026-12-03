import { erc20Abi } from "@/abis/erc20Abi";
import { PSM3Abi } from "@/abis/PSM3Abi";
import { config } from "@/config/wagmi";
import { CHAIN_ID, collateral, PSM3_ADDRESSES, TOKENS_BY_CHAIN } from "@/utils/constants";
import { useQuery } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { Address, formatUnits } from "viem";

const convertToShares = async (asset: Address, amount: bigint) => {
  return (await readContract(config, {
    address: PSM3_ADDRESSES[CHAIN_ID],
    chainId: CHAIN_ID,
    abi: PSM3Abi,
    functionName: "previewSwapExactIn",
    args: [asset, collateral.address, amount],
  })) as bigint;
};

export const useConvertToShares = ({ asset, amount }: { asset: Address; amount: bigint }) => {
  return useQuery({
    enabled: amount > 0n,
    queryKey: ["useConvertToShares", asset, amount.toString()],
    queryFn: () => convertToShares(asset, amount),
  });
};

const convertToAssets = async (asset: Address, amount: bigint) => {
  return (await readContract(config, {
    address: PSM3_ADDRESSES[CHAIN_ID],
    chainId: CHAIN_ID,
    abi: PSM3Abi,
    functionName: "previewSwapExactIn",
    args: [collateral.address, asset, amount],
  })) as bigint;
};

export const useConvertToAssets = ({ asset, amount }: { asset: Address; amount: bigint }) => {
  return useQuery({
    enabled: amount > 0n,
    queryKey: ["useConvertToAssets", asset, amount.toString()],
    queryFn: () => convertToAssets(asset, amount),
  });
};

const ONE_SUSDS = 10n ** 18n;

/**
 * Dollars per sUSDS: what the PSM pays in USDS (1:1 with the dollar) for one sUSDS. sUSDS accrues
 * the savings rate, so it drifts above 1 and a sUSDS figure understates the dollar amount.
 */
export const useSusdsUsdRate = () => {
  const { data } = useConvertToAssets({ asset: TOKENS_BY_CHAIN[CHAIN_ID].USDS, amount: ONE_SUSDS });
  return data === undefined ? undefined : Number(formatUnits(data, 18));
};

/**
 * How much of `assetOut` the PSM3 can pay right now. It pays USDC from its `pocket` (which can be
 * another contract) and the other assets from itself, as in seer-pm-sdk `fetchPsm3AvailableLiquidity`.
 */
const fetchPsm3AvailableOut = async (assetOut: Address) => {
  const psm3 = PSM3_ADDRESSES[CHAIN_ID];
  const holder =
    assetOut.toLowerCase() === TOKENS_BY_CHAIN[CHAIN_ID].USDC.toLowerCase()
      ? ((await readContract(config, {
          address: psm3,
          chainId: CHAIN_ID,
          abi: PSM3Abi,
          functionName: "pocket",
        })) as Address)
      : psm3;
  return (await readContract(config, {
    address: assetOut,
    chainId: CHAIN_ID,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [holder],
  })) as bigint;
};

export const usePsm3AvailableOut = (assetOut: Address | undefined) => {
  return useQuery({
    enabled: !!assetOut,
    queryKey: ["usePsm3AvailableOut", assetOut],
    queryFn: () => fetchPsm3AvailableOut(assetOut!),
    // Other users drain and refill the PSM3 while the dialog is open.
    refetchInterval: 30_000,
  });
};
