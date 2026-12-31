import { config } from "@/config/wagmi";
import { CHAIN_ID } from "@/utils/constants";
import { TradeError } from "@/utils/errors";
import { readContract } from "@wagmi/core";
import { formatEther, parseAbi, type Address } from "viem";

/** Optimism's own fee contract, at the same address on every OP Stack chain */
const FEE_ORACLE: Address = "0x420000000000000000000000000000000000000F";
const oracleAbi = parseAbi(["function getL1FeeUpperBound(uint256) view returns (uint256)"]);

/**
 * What transactions of these sizes (in bytes) cost on top of their gas. Optimism also charges for the
 * room a transaction takes on Ethereum, outside its gas limit, and refuses one whose sender cannot pay
 * that too. So a key holding the gas limit alone can never send its last transaction.
 *
 * Twice the figure of now, since it moves with Ethereum. What is not used goes back with the rest.
 */
export const dataFee = async (sizes: number[], gasCost: bigint): Promise<bigint> => {
  try {
    const fees = await Promise.all(
      sizes.map((size) =>
        readContract(config, {
          address: FEE_ORACLE,
          abi: oracleAbi,
          functionName: "getL1FeeUpperBound",
          args: [BigInt(size)],
          chainId: CHAIN_ID,
        }),
      ),
    );
    return 2n * fees.reduce((sum, fee) => sum + fee, 0n);
  } catch (e) {
    console.warn("The data fee could not be read:", e);
    // About ten times its usual share
    return gasCost / 10n;
  }
};

/** Two digits that count, rounded up: what is sent must be enough */
export const formatEthUp = (wei: bigint) => {
  const unit = 10n ** BigInt(Math.max(wei.toString().length - 2, 0));
  return formatEther(((wei + unit - 1n) / unit) * unit);
};

/** 0.00001 ETH. Less than that is nothing anyone would send, and gone with the next change of the fees. */
const LEAST_TO_SEND = 10n ** 13n;

/** The person's wallet has too little ETH: how much more it needs, and where to send it */
export const shortOfEth = (address: Address, missing: bigint) =>
  new TradeError(
    "Not enough ETH on Optimism for the network fee.",
    // Fees move while the ETH is on its way
    `Send at least ${formatEthUp(missing * 3n > LEAST_TO_SEND * 2n ? (missing * 3n) / 2n : LEAST_TO_SEND)} ETH on Optimism to your connected wallet, ${address}. Then try again here. What this run does not use goes back to that wallet.`,
  );
