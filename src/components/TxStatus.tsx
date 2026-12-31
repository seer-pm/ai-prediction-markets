import { ErrorPanel, StateBox, TxLink } from "@/components/ui";
import { useAfter } from "@/utils/useAfter";
import { useSentTx, type TxOf } from "@/stores/sentTxStore";
import { isWalletStop } from "@/utils/walletGuard";
import type { ReactNode } from "react";

/** Optimism has a block every 2 seconds: past this it is no longer the usual wait */
const SLOW_MS = 20_000;
/** By now a wallet window that was seen would have been answered */
const UNSEEN_MS = 20_000;

/** The wallet's turn. `what` says what is asked for, when the request is one of several. */
export function WalletAsks({ asking, step, what }: { asking: "send" | "sign"; step?: string; what?: ReactNode }) {
  const isUnseen = useAfter(UNSEEN_MS, asking);
  return (
    <StateBox
      follow
      kind="asks"
      step={step}
      title={asking === "sign" ? "Sign in your wallet" : "Confirm in your wallet"}
    >
      {what && <>{what}{"\n"}</>}
      {isUnseen
        ? "Your wallet has not answered yet. Its window can be behind this one. On a phone, open the wallet app. "
        : "Open your wallet and approve the request. "}
      {asking === "sign" ? "A signature is free and moves no money." : "It is not sent until you do."}
    </StateBox>
  );
}

/** Whose turn it is, from the press until the network has confirmed */
export function TxProgress({ of, preparing = "Preparing the transaction", isOneOfMany, step: place }: {
  /** The action whose requests it shows, and no other's */
  of: TxOf;
  preparing?: string;
  isOneOfMany?: boolean;
  /** "Step 2 of 4" */
  step?: string;
}) {
  const { asking, isSent, hash, about } = useSentTx(of);
  const step = place ?? (isOneOfMany ? about : undefined);
  const isSlow = useAfter(SLOW_MS, !!isSent);
  // Most of the time the wallet opens at once
  const isShown = useAfter(300);
  if (isSent)
    return (
      <StateBox follow kind="working" step={step} title="Sent. Waiting for Optimism to confirm it.">
        {isSlow
          ? "This takes longer than usual. It is already sent, so do not send it again. "
          : "There is nothing more to do in your wallet. Keep this page open. "}
        {hash && <TxLink hash={hash} />}
      </StateBox>
    );
  if (asking) return <WalletAsks asking={asking} step={step} />;
  if (!isShown) return null;
  return (
    <StateBox follow kind="working" step={place} title={preparing}>
      Your wallet asks you to confirm in a moment.
    </StateBox>
  );
}

/**
 * Above a dialog's buttons: who has to act now, then what became of it. What the wallet's network or account
 * stopped is said by OptimismAction, in the same place.
 */
export function TxStatus({
  of, busy, error, title, money, isOneOfMany, onDismiss,
}: {
  of: TxOf;
  busy: boolean;
  error?: unknown;
  /** Of a failure: "Deposit failed" */
  title?: string;
  /** Where the money is while nothing was sent: "in your wallet" */
  money?: string;
  /** The window can send more than one: name the one under way */
  isOneOfMany?: boolean;
  onDismiss?: () => void;
}) {
  if (busy) return <TxProgress of={of} isOneOfMany={isOneOfMany} />;
  if (!error || isWalletStop(error)) return null;
  return <ErrorPanel follow title={title} error={error} money={money} onDismiss={onDismiss} />;
}
