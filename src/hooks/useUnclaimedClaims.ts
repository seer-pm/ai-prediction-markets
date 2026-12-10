import {
  useCheckNewTradeExecutorCreated,
  useCheckOldTradeExecutorCreated,
} from "@/hooks/useCheckTradeExecutorCreated";
import { useRedeemableScan } from "@/hooks/useRedeemableScan";
import { useWalletStore } from "@/stores/walletStore";
import { TAB_CONTESTS } from "@/utils/contests";
import { useMemo } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";

/**
 * Contests whose redeem path works from the deprecated executor.
 *
 * Round 1 signs its batch with the owner wallet directly (`useRedeemToTradeExecutor`), and
 * Originality takes an `isOldWallet` flag that swaps the session key for the owner
 * (`useRedeemOriginality`). The other four submit through a session key that `OldTradeExecutor` —
 * `onlyOwner`, no session-key mechanism — cannot run, and hide their button behind `canTrade`,
 * which is false on the deprecated wallet by construction. A row for one of those would send the
 * reader to a tab with no button, so they are left out entirely.
 */
const DEPRECATED_REDEEMABLE = new Set(["round1", "round2"]);

/** Contests in tab-bar order. One that is not in the bar has no panel to open, so it gets no row. */
const CONTESTS = TAB_CONTESTS;

/**
 * The settled contests the connected participant still holds winning positions in, on either trade
 * wallet, and how to select the wallet that holds one. Shared by the Unclaimed payouts banner and the
 * Run page's view of an ended contest, so the two cannot disagree.
 *
 * Only claims that lead somewhere are listed: one stranded on the deprecated wallet in a contest that
 * cannot redeem from it is left out, because there is nothing the reader could do about it.
 */
export function useUnclaimedClaims() {
  const { address: account } = useAccount();
  const { data: newExecutor } = useCheckNewTradeExecutorCreated(account);
  const { data: oldExecutor } = useCheckOldTradeExecutorCreated(account);
  const isUseOldWallet = useWalletStore((s) => s.isUseOldWallet);
  const toggleIsUseOldWallet = useWalletStore((s) => s.toggleIsUseOldWallet);

  const scan = useRedeemableScan(account);
  const current = newExecutor?.isCreated ? newExecutor.predictedAddress : undefined;
  const deprecated = oldExecutor?.isCreated ? oldExecutor.predictedAddress : undefined;

  const claims = useMemo(() => {
    const wallets: Array<{ address: Address | undefined; isDeprecated: boolean }> = [
      { address: current, isDeprecated: false },
      { address: deprecated, isDeprecated: true },
    ];
    return wallets.flatMap(({ address, isDeprecated }) => {
      const held = address && scan.data?.wallets[address.toLowerCase()];
      if (!held) return [];
      return CONTESTS.filter(
        (contest) =>
          held[contest.id] && (!isDeprecated || DEPRECATED_REDEEMABLE.has(contest.id)),
      ).map((contest) => ({ contest, isDeprecated }));
    });
  }, [scan.data, current, deprecated]);

  /**
   * A contest's panel reads balances from whichever wallet is selected, so the claim has to be the
   * selected one before the panel mounts or its redeem button will not be there.
   */
  const selectWallet = (isDeprecated: boolean) => {
    if (isDeprecated !== isUseOldWallet) toggleIsUseOldWallet();
  };

  return {
    account,
    scan,
    claims,
    isUseOldWallet,
    selectWallet,
    /** Both trade-wallet checks are in */
    walletsKnown: newExecutor !== undefined && oldExecutor !== undefined,
    /** Either trade wallet exists */
    hasTradeWallet: !!(current || deprecated),
  };
}
