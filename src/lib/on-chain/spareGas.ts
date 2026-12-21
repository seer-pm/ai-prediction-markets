import { config } from "@/config/wagmi";
import { CHAIN_ID, OPTIMISM_MAX_TX_GAS } from "@/utils/constants";
import { estimateGas } from "@wagmi/core";
import type { Address, Hex } from "viem";

/** The person is waiting for their wallet to open */
const PATIENCE = 5_000;

/**
 * The gas limit for a swap that the person's own wallet sends: half as much again as the estimate.
 *
 * A node estimates as if the swap were in its latest block. When someone else traded in the pool in that
 * very block, the pool leaves out one of its writes (it keeps one price a second), which the real swap,
 * later, does have to pay for. MetaMask adds nothing to an estimate on Optimism, so the swap then ran out
 * of gas and was refused. Only gas that is used is paid for.
 *
 * Undefined when there is no estimate: the wallet makes its own, and says why it can't.
 */
export const spareGas = async (call: { account: Address; to: Address; data: Hex }): Promise<bigint | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const estimate = await Promise.race([
      estimateGas(config, { ...call, chainId: CHAIN_ID }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), PATIENCE);
      }),
    ]);
    if (!estimate) return undefined;
    const limit = (estimate * 3n) / 2n;
    return limit < OPTIMISM_MAX_TX_GAS ? limit : OPTIMISM_MAX_TX_GAS;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
};
