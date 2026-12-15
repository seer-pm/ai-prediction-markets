import { Address, Hex } from "viem";
import { CHAIN_ID } from "@/utils/constants";
import { useCapabilities } from "wagmi";

export type Execution = {
  to: Address;
  value: bigint;
  data: Hex;
};

export function useCheck7702Support(): { supports7702: boolean; isLoading: boolean } {
  const { data: capabilities, isLoading } = useCapabilities();

  // On Optimism, where everything is sent, whatever network the wallet is on now
  const status = capabilities?.[CHAIN_ID]?.atomic?.status;
  return { supports7702: status === "ready" || status === "supported", isLoading };
}
