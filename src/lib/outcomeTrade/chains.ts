import type { Token } from "@/types";
import {
  CHAIN_ID,
  collateral,
  CONDITIONAL_TOKENS,
  OPTIMISM_MAX_TX_GAS,
  QUOTER_V2_ADDRESSES,
  UNISWAP_FACTORY_ADDRESSES,
  UNISWAP_ROUTER_ADDRESSES,
} from "@/utils/constants";
import type { Address } from "viem";

/**
 * What the Buy/Sell box needs to know of a chain. Everything in this folder takes the chain from the
 * market it trades, so a contest on another chain (Base) needs its entry here and nothing else of it.
 */
export interface TradeChain {
  id: number;
  /** What Seer's top-level markets on this chain settle in */
  collateral: Token;
  /** The most gas one transaction may use */
  maxTxGas: bigint;
  blockSeconds: number;
  /** Where a market's payouts are reported */
  conditionalTokens: Address;
  v3: { factory: Address; quoter: Address; router: Address };
  v4: {
    stateView: Address;
    quoter: Address;
    /** Uniswap's Universal Router, version 2: the same address in its docs and its own repository */
    router: Address;
    /** Seer's limit-order pools: one shape per pair (seer-pm-order-book/src/order-book-config.ts) */
    pool: { fee: number; tickSpacing: number; hooks: Address };
    /** The block that put the limit-order hook on the chain: no order is older */
    ordersFrom: bigint;
  };
}

const CHAINS: Record<number, TradeChain> = {
  [CHAIN_ID]: {
    id: CHAIN_ID,
    collateral,
    maxTxGas: OPTIMISM_MAX_TX_GAS,
    blockSeconds: 2,
    conditionalTokens: CONDITIONAL_TOKENS[CHAIN_ID],
    v3: {
      factory: UNISWAP_FACTORY_ADDRESSES[CHAIN_ID],
      quoter: QUOTER_V2_ADDRESSES[CHAIN_ID],
      router: UNISWAP_ROUTER_ADDRESSES[CHAIN_ID],
    },
    v4: {
      stateView: "0xc18a3169788f4f75a170290584eca6395c75ecdb",
      quoter: "0x1f3131a13296fb91c90870043742c3cdbff1a8d7",
      router: "0x851116d9223fabed8e56c0e6b8ad0c31d98b3507",
      pool: { fee: 100, tickSpacing: 60, hooks: "0x1f78e79c20d1e77526ac21e3651fabfc22035040" },
      ordersFrom: 154_924_498n,
    },
  },
};

/** Undefined for a chain the box cannot trade on yet */
export const tradeChain = (chainId: number): TradeChain | undefined => CHAINS[chainId];

export const tradeChains = () => Object.values(CHAINS);
