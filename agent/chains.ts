import {
  CREATE_FACTORIES,
  QUOTER_V2_ADDRESSES,
  ROUTER_ADDRESSES,
  UNISWAP_FACTORY_ADDRESSES,
  UNISWAP_ROUTER_ADDRESSES,
} from "@/utils/constants";
import { defineChain, type Address, type Chain } from "viem";

/** What the script needs to know about a chain. A contest on a chain missing here is refused. */
export interface AgentChain {
  id: number;
  name: string;
  /** A public address that needs no key; DEEP_RPC_URL (or --rpc-env) replaces it. */
  rpc: string;
  explorer: string;
  multicall: Address;
  /** Seer: reads a market whole. `marketFactory` only supplies shared addresses to it. */
  marketView: Address;
  marketFactory: Address;
  /** Seer: split, merge, redeem. */
  router: Address;
  /** Where every market's result is written down, and where its questions are answered. */
  conditionalTokens: Address;
  reality: Address;
  /** Makes the trade wallet at an address fixed by its owner. */
  createCall: Address;
  uniswapFactory: Address;
  uniswapQuoter: Address;
  uniswapRouter: Address;
  /** Optimism refuses a transaction with a higher gas limit. */
  maxTxGas: bigint;
  /** The most blocks the public node answers for in one question about past events. */
  logsRange: number;
  /** The chain also charges for publishing a transaction to Ethereum; this contract prices that. */
  l1FeeOracle?: Address;
}

export const CHAINS: Record<number, AgentChain> = {
  10: {
    id: 10,
    name: "Optimism",
    rpc: "https://mainnet.optimism.io",
    explorer: "https://optimistic.etherscan.io",
    multicall: "0xca11bde05977b3631167028862be2a173976ca11",
    marketView: "0x336695ec9efbafd6322fb82eaadbcda02e38f348",
    marketFactory: "0x886Ef0A78faBbAE942F1dA1791A8ed02a5aF8BC6",
    router: ROUTER_ADDRESSES[10],
    conditionalTokens: "0x8bdC504dC3A05310059c1c67E0A2667309D27B93",
    reality: "0x0eF940F7f053a2eF5D6578841072488aF0c7d89A",
    createCall: CREATE_FACTORIES[10],
    uniswapFactory: UNISWAP_FACTORY_ADDRESSES[10],
    uniswapQuoter: QUOTER_V2_ADDRESSES[10],
    uniswapRouter: UNISWAP_ROUTER_ADDRESSES[10],
    maxTxGas: 16_777_216n,
    logsRange: 10_000,
    l1FeeOracle: "0x420000000000000000000000000000000000000F",
  },
};

export const viemChain = (chain: AgentChain): Chain =>
  defineChain({
    id: chain.id,
    name: chain.name,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [chain.rpc] } },
    contracts: { multicall3: { address: chain.multicall } },
  });
