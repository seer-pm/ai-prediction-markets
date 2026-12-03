import { optimism } from "viem/chains";
import { TOKENS_BY_CHAIN } from "./constants";

/**
 * Spark drained its Optimism PSM3 on 2026-11-23 and set its rate limits there to zero, so a
 * USDC/USDS <-> sUSDS swap on Optimism only goes through for a few dollars. sUSDS comes and goes
 * through Sky's native bridge with Ethereum instead (in: minutes, out: about 7 days).
 * See D:\Code\docs\SPARK_OPTIMISM_SUSDS.md. Same approach as Seer (seer-pm/demo PR #514).
 */

const MAINNET_CHAIN_ID = 1;
/** sUSDS on Ethereum, the native bridge's other side (seer-pm-sdk `SKY_MAINNET_TOKENS.sUSDS`). */
export const MAINNET_SUSDS = "0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD";

export type BridgeDirection = "toEthereum" | "toOptimism";

/** Superbridge, preset to move sUSDS over Sky's native bridge between Optimism and Ethereum. */
export function superbridgeSusdsUrl(direction: BridgeDirection): string {
  const opSusds = TOKENS_BY_CHAIN[optimism.id].sUSDS;
  const [fromChainId, fromToken, toChainId, toToken] =
    direction === "toEthereum"
      ? [optimism.id, opSusds, MAINNET_CHAIN_ID, MAINNET_SUSDS]
      : [MAINNET_CHAIN_ID, MAINNET_SUSDS, optimism.id, opSusds];
  return `https://superbridge.app/?fromChainId=${fromChainId}&toChainId=${toChainId}&fromTokenAddress=${fromToken}&toTokenAddress=${toToken}`;
}

/** Seer's Trade Collateral page converts USDC or USDS to sUSDS on Ethereum, before bridging in. */
export const SEER_TRADE_COLLATERAL_URL = "https://app.seer.pm/trade-collateral";

/**
 * Whether the PSM3 can pay a quoted swap. Its previews only apply the exchange rate, so a swap
 * above what it holds still gets a normal quote and then reverts on chain.
 *
 * `undefined` while either side is unknown: the caller must not let the swap start then, because
 * the approve goes out first and the user would pay for it before the revert.
 */
export function canPsm3Pay(
  quotedOut: bigint | undefined,
  availableOut: bigint | undefined,
): boolean | undefined {
  if (quotedOut === undefined || availableOut === undefined) return undefined;
  return quotedOut <= availableOut;
}
