import { optimism } from "viem/chains";
import { TOKENS_BY_CHAIN } from "./constants";

/**
 * Sky's native bridge with Ethereum moves sUSDS of any size in (minutes) and out (about 7 days). On
 * Optimism itself only our small Uniswap pool swaps it (utils/susdsPool): Spark drained its PSM3 on
 * 2026-11-23. See D:\Code\docs\SPARK_OPTIMISM_SUSDS.md.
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
