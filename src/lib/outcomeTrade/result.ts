import type { SeerRef } from "@/utils/seerLinks";
import { readContracts, type Config } from "@wagmi/core";
import { parseAbi, type Address } from "viem";
import { tradeChain } from "./chains";

const marketAbi = parseAbi([
  "function numOutcomes() view returns (uint256)",
  "function conditionId() view returns (bytes32)",
]);
const payoutAbi = parseAbi([
  "function payoutDenominator(bytes32) view returns (uint256)",
  "function payoutNumerators(bytes32, uint256) view returns (uint256)",
]);

export type MarketResult = number | "invalid" | null;

/** See useMarketResult. An error where the chain could not be asked, never "no result yet". */
export async function readMarketResult(config: Config, { chainId: on, id, outcome = 0 }: SeerRef): Promise<MarketResult> {
  const chain = tradeChain(on);
  if (!chain) throw new Error(`Chain ${on} is not one this site reads.`);
  const chainId = on as never;
  const market = { address: id as Address, abi: marketAbi } as const;
  const [count, condition] = await readContracts(config, {
    allowFailure: false,
    contracts: [
      { ...market, chainId, functionName: "numOutcomes" },
      { ...market, chainId, functionName: "conditionId" },
    ],
  });
  const payouts = { address: chain.conditionalTokens, abi: payoutAbi } as const;
  // numOutcomes leaves "Invalid" out, which the market lists last
  const [total, own, invalid] = await readContracts(config, {
    allowFailure: false,
    contracts: [
      { ...payouts, chainId, functionName: "payoutDenominator", args: [condition] },
      { ...payouts, chainId, functionName: "payoutNumerators", args: [condition, BigInt(outcome)] },
      { ...payouts, chainId, functionName: "payoutNumerators", args: [condition, count] },
    ],
  });
  if (total === 0n) return null;
  return invalid > 0n ? "invalid" : Number((own * 1_000_000n) / total) / 1_000_000;
}
