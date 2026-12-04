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

const wagmiAdapter = new WagmiAdapter({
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
