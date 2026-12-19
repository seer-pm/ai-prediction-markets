import { BASE_RPC, MAINNET_RPC } from "@/config/rpc";
import { createPublicClient, fallback, http, parseAbi } from "viem";
import { base, mainnet } from "viem/chains";

const ONE = 10n ** 18n;

const VAULT = "0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD";
const BASE_PSM3 = "0x1601843c5E9bC251A3272907010AFa41Fa18347E";
const BASE_SUSDS = "0x5875eEE11Cf8398102FdAd704C9E96607675467a";
const BASE_USDS = "0x820C137fa70C8691f0e44Dc420a5e53c168921Dc";

const abi = parseAbi([
  "function convertToAssets(uint256) view returns (uint256)",
  "function previewSwapExactIn(address, address, uint256) view returns (uint256)",
]);

// Read-only, and apart from wagmi, which would offer these networks in the wallet window. One short try
// per address: a network that does not answer must not hold up the swap.
const quick = { timeout: 4_000, retryCount: 0 };
const ethereum = createPublicClient({ chain: mainnet, transport: http(MAINNET_RPC, quick) });
const onBase = createPublicClient({
  chain: base,
  transport: fallback([http(BASE_RPC, quick), http("https://mainnet.base.org", quick)], { retryCount: 0 }),
});

/** sUSDS only gains on the dollar it started at, so less is a bad read. */
const sound = (rate: bigint) => {
  if (rate < ONE) throw new Error("Unexpected sUSDS rate");
  return rate;
};

/**
 * The full sUSDS rate: dollars per sUSDS, 18 decimals. Read from the savings vault on Ethereum, which
 * sets it, or else from Base's PSM3. Never from Optimism, where Spark no longer refreshes it. Same as
 * Seer's app (seer-pm/demo PR #518).
 */
export const fetchFullSusdsRate = async (): Promise<bigint> => {
  try {
    return sound(
      await ethereum.readContract({ address: VAULT, abi, functionName: "convertToAssets", args: [ONE] }),
    );
  } catch {
    return sound(
      await onBase.readContract({
        address: BASE_PSM3,
        abi,
        functionName: "previewSwapExactIn",
        args: [BASE_SUSDS, BASE_USDS, ONE],
      }),
    );
  }
};
