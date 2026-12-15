import { useAccount } from "wagmi";

/**
 * Whether a dialog with a wallet request out can be closed. Not while a connected wallet decides:
 * closing would hide a request that still goes on. Once the wallet is gone it can't answer any
 * more, so the dialog lets the person out, and closing it forgets the request (`forget`).
 */
export function useCanLeave(isPending: boolean, forget: () => void) {
  const { isConnected } = useAccount();
  const canLeave = !isPending || !isConnected;
  const leave = (onOpenChange: (open: boolean) => void) => (open: boolean) => {
    if (!open && isPending) forget();
    onOpenChange(open);
  };
  return { canLeave, leave };
}
