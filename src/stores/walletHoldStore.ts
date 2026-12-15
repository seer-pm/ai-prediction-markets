import { useEffect, useId, useMemo } from "react";
import { getAddress, type Address } from "viem";
import { create } from "zustand";
import { useAccount } from "wagmi";

/**
 * The connected account, always checksummed. A phone over WalletConnect can name the same account
 * in lowercase when it adds a network: everything keyed by the account (the trade wallet lookup)
 * would then start over, and the open Deposit dialog with it.
 */
export function useConnectedAddress(): Address | undefined {
  const { address } = useAccount();
  return useMemo(() => (address ? getAddress(address) : undefined), [address]);
}

/**
 * The account an open wallet dialog is for.
 *
 * Nearly every dialog hangs on the connected account: without one its panel has no trade wallet and
 * takes it off the screen, message and all. So while such a dialog is open its account stays, also
 * when the wallet drops out; and once something is under way, or was stopped, also when the wallet
 * moves to another account. The dialog can then say what happened. Closing it lets go.
 */
const useWalletHoldStore = create<{
  account?: string;
  /** Per open dialog: whether another account has to wait until it closes */
  dialogs: Record<string, boolean>;
}>()(() => ({ dialogs: {} }));

const isPinned = (dialogs: Record<string, boolean>) => Object.values(dialogs).some(Boolean);

const release = (id: string) =>
  useWalletHoldStore.setState((s) => {
    if (!(id in s.dialogs)) return s;
    const dialogs = { ...s.dialogs };
    delete dialogs[id];
    return { dialogs, account: Object.keys(dialogs).length ? s.account : undefined };
  });

/** For an open dialog. `pinned`: what it shows belongs to this account only. */
export function useHoldWallet(enabled: boolean, pinned: boolean) {
  const id = useId();
  const address = useConnectedAddress();

  useEffect(() => {
    if (!enabled) return release(id);
    useWalletHoldStore.setState((s) => {
      const dialogs = { ...s.dialogs, [id]: pinned };
      return { dialogs, account: isPinned(dialogs) ? (s.account ?? address) : (address ?? s.account) };
    });
  }, [enabled, id, pinned, address]);

  useEffect(() => () => release(id), [id]);
}

/** The connected account, or the one an open dialog holds on to. */
export function useWalletAccount() {
  const address = useConnectedAddress();
  const { account, dialogs } = useWalletHoldStore();
  const held = account as typeof address;
  return isPinned(dialogs) ? held : (address ?? held);
}
