import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { createAppKit } from "@reown/appkit/react";
import { fallback, http } from "wagmi";
import { optimism } from "wagmi/chains";
import { useThemeStore } from "../stores/themeStore";
import { OPTIMISM_RPC } from "./rpc";

const projectId = import.meta.env.VITE_WC_PROJECT_ID;

/**
 * Shared by wagmi and by the standalone session-key wallet clients. Those used to be built with a
 * bare `http()`, which resolves to optimism's public default RPC — so batches were simulated
 * against drpc but broadcast to a rate-limited endpoint with no fallback.
 */
export const OPTIMISM_TRANSPORT = fallback([
  http(OPTIMISM_RPC),
  http("https://mainnet.optimism.io"),
]);

/**
 * Reown has a browser wallet switch to Optimism as it connects, and someone who refuses can't connect
 * at all. Reading needs no switch: without a network in the request the wallet connects on the one it
 * is on. Reown's own email wallet (ID_AUTH) is created on the network it is given, so it keeps it.
 */
class AnyNetworkAdapter extends WagmiAdapter {
  public override connect(params: Parameters<WagmiAdapter["connect"]>[0]) {
    return super.connect(params.id === "ID_AUTH" ? params : { ...params, chainId: undefined });
  }
}

const wagmiAdapter = new AnyNetworkAdapter({
  networks: [optimism],
  projectId,
  transports: {
    [optimism.id]: OPTIMISM_TRANSPORT,
  },
  batch: {
    multicall: {
      wait: 20,
    },
  }
});

export const config = wagmiAdapter.wagmiConfig;

createAppKit({
  adapters: [wagmiAdapter],
  networks: [optimism],
  projectId,
  features: {
    analytics: true,
  },
  // Without this Reown covers every page with "Switch network" while the wallet is on another network.
  // Reading needs no network; what does need Optimism asks for it itself (utils/onOptimism).
  allowUnsupportedChain: true,
  // The InfoFi palette and type, so the wallet modal reads as part of the app. The mode follows
  // the app's theme at runtime (see `useThemeStore` in App.tsx).
  themeMode: useThemeStore.getState().theme,
  themeVariables: {
    "--w3m-accent": "#7D33FF",
    "--w3m-color-mix": "#7D33FF",
    "--w3m-color-mix-strength": 4,
    "--w3m-font-family": '"Host Grotesk", "Helvetica Neue", Arial, sans-serif',
    "--w3m-border-radius-master": "2px",
  },
});

declare module "wagmi" {
  interface Register {
    config: typeof config;
  }
}
