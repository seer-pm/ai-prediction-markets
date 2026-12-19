import { PSM3Abi } from "@/abis/PSM3Abi";
import { config } from "@/config/wagmi";
import { CHAIN_ID, collateral, PSM3_ADDRESSES, TOKENS_BY_CHAIN } from "@/utils/constants";
import { useQuery } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { formatUnits } from "viem";

const ONE_SUSDS = 10n ** 18n;

/**
 * Dollars per sUSDS, 18 decimals: what Spark's PSM3 quotes in USDS (1:1 with the dollar) for one.
 * For the dollar figures only, which a small drift doesn't change: its money left on 2026-11-23 and
 * Spark no longer refreshes its rate. A swap is held against lib/on-chain/susdsRate instead.
 */
const fetchSusdsUsdRate = async () =>
  (await readContract(config, {
    address: PSM3_ADDRESSES[CHAIN_ID],
    chainId: CHAIN_ID,
    abi: PSM3Abi,
    functionName: "previewSwapExactIn",
    args: [collateral.address, TOKENS_BY_CHAIN[CHAIN_ID].USDS, ONE_SUSDS],
  })) as bigint;

export const useSusdsUsdRateQuery = () =>
  useQuery({ queryKey: ["useSusdsUsdRate"], queryFn: fetchSusdsUsdRate });

/** sUSDS accrues the savings rate, so it drifts above 1 and a sUSDS figure understates the dollar amount. */
export const useSusdsUsdRate = () => {
  const { data } = useSusdsUsdRateQuery();
  return data === undefined ? undefined : Number(formatUnits(data, 18));
};
