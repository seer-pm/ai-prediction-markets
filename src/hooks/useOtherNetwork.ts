import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { CHAIN_ID } from "@/utils/constants";
import { switchToOptimism } from "@/utils/onOptimism";

/** wagmi only knows Optimism, the one network this app uses */
const NETWORK_NAMES: Record<number, string> = {
  1: "Ethereum",
  56: "BNB Chain",
  100: "Gnosis",
  137: "Polygon",
  8453: "Base",
  42161: "Arbitrum",
};

/** A connected wallet on another network, and the one press that asks it to switch */
export function useOtherNetwork() {
  const { isConnected, chainId } = useAccount();
  const [isAsking, setIsAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  // What went wrong belongs to the network it went wrong on
  useEffect(() => setProblem(undefined), [chainId]);

  const askToSwitch = async () => {
    setIsAsking(true);
    setProblem(undefined);
    try {
      await switchToOptimism();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setIsAsking(false);
    }
  };

  return {
    isElsewhere: isConnected && chainId !== CHAIN_ID,
    network: NETWORK_NAMES[chainId ?? 0] ?? "another network",
    problem,
    isAsking,
    askToSwitch,
    // Stays ready to press while the wallet decides: a wallet window is easily lost, and the next press brings it back
    label: isAsking ? "Ask again" : "Switch to Optimism",
  };
}
