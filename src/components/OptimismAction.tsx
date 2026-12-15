import { useAppKit } from "@reown/appkit/react";
import type { ReactNode } from "react";
import { useAccount } from "wagmi";
import { Button } from "@/components/ui";
import { useOtherNetwork } from "@/hooks/useOtherNetwork";
import { useHoldWallet } from "@/stores/walletHoldStore";
import { cn } from "@/utils/cn";
import { AccountChangedError, DISCONNECTED, isWalletStop, nextStep, short, type WalletStopError } from "@/utils/walletGuard";

export const NetworkNote = ({ children, className }: { children: ReactNode; className?: string }) => (
  <p className={cn("dp-net-note", className)} role="status">
    {children}
  </p>
);

/** What a stop says beside the button. Connected again, or back on its account, only where the money is. */
const inDialog = (stop: WalletStopError, address?: string) => {
  const changed = stop instanceof AccountChangedError;
  const isOver = address && (changed ? short(address) === stop.owner : stop.message === DISCONNECTED);
  const message = changed
    ? `Your wallet changed accounts. Change it back to ${stop.owner} to go on, or close this and start again with the other one.`
    : stop.message;
  return [!isOver && message, stop.note].filter(Boolean).join(" ");
};

/**
 * Around a dialog's button that has the wallet sign or send something. On another network it is
 * "Switch to Optimism" first, with the reason above it, and the button itself again after the
 * switch. If the wallet drops out while the dialog is open, it is "Connect wallet".
 */
export function OptimismAction({
  busy = false,
  error,
  form,
  children,
}: {
  /** What was sent is under way: its own button shows that */
  busy?: boolean;
  /** Of the last try: shown here if the wallet's network or account stopped it (see `isWalletStop`) */
  error?: unknown;
  /** The form the button submits, when there is one */
  form?: string;
  children: ReactNode;
}) {
  const { address, isConnected } = useAccount();
  const { isElsewhere, network, problem, askToSwitch, label } = useOtherNetwork();
  const { open } = useAppKit();
  const isStopped = !busy && isWalletStop(error);
  const stopped = isStopped ? inDialog(error, address) : undefined;
  useHoldWallet(true, busy || isStopped);

  const step = nextStep({ busy, isConnected, isElsewhere });
  if (step === "go") {
    return (
      <>
        {stopped && <NetworkNote>{stopped}</NetworkNote>}
        {children}
      </>
    );
  }
  return (
    <>
      <NetworkNote>
        {step === "connect"
          ? (stopped || DISCONNECTED)
          : (problem ?? (stopped || `Your wallet is on ${network}. This needs Optimism.`))}
      </NetworkNote>
      {/* Holds the form: without a submit button of its own, Enter in the amount would send past this one */}
      {form && <button type="submit" form={form} disabled hidden />}
      {step === "connect" ? (
        <Button variant="primary" fullWidth onClick={() => void open({ view: "Connect" })}>
          Connect wallet
        </Button>
      ) : (
        <Button variant="primary" fullWidth onClick={() => void askToSwitch()}>
          {label}
        </Button>
      )}
    </>
  );
}
