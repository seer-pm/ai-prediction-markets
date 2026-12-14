import { OPTIMISM_TRANSPORT } from "@/config/wagmi";
import { createWalletClient, type PrivateKeyAccount } from "viem";
import { optimism } from "viem/chains";

/**
 * A session key's own client. It signs by itself and always on Optimism, whatever network the
 * person's wallet is on, so nothing it sends passes `@/utils/onOptimism`.
 *
 * Same transport the simulations run through — a batch that simulates on drpc must not be broadcast
 * to a different, rate-limited endpoint.
 */
export const createSessionWallet = (account: PrivateKeyAccount) =>
  createWalletClient({ account, chain: optimism, transport: OPTIMISM_TRANSPORT });
