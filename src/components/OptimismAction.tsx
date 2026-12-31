import { useAppKit } from "@reown/appkit/react";
import type { ReactNode } from "react";
import { useAccount } from "wagmi";
import { Button, StateBox } from "@/components/ui";
import { useOtherNetwork } from "@/hooks/useOtherNetwork";
import { useHoldWallet } from "@/stores/walletHoldStore";
import { AccountChangedError, DISCONNECTED, isWalletStop, nextStep, short, type WalletStopError } from "@/utils/walletGuard";

/** The wallet is on another network, or gone: what has to be done first, or that the wallet asks for it now */
export const NetworkNote = ({
  children, className, isAsking = false, problem, title = "Switch to Optimism first",
}: {
  children?: ReactNode;
  className?: string;
  isAsking?: boolean;
  /** Why the last switch did not work */
  problem?: string;
  title?: string;
}) =>
  isAsking ? (
    <StateBox kind="asks" title="Confirm in your wallet" className={className}>
      Your wallet asks you to switch to Optimism. This is free and moves no money.
    </StateBox>
  ) : (
    <StateBox kind={problem ? "stopped" : "needs"} title={problem ? "The network was not switched" : title} className={className}>
      {problem ?? children}
    </StateBox>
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
  const { isElsewhere, network, problem, isAsking, askToSwitch, label } = useOtherNetwork();
  const { open } = useAppKit();
  const isStopped = !busy && isWalletStop(error);
  const stopped = isStopped ? inDialog(error, address) : undefined;
  useHoldWallet(true, busy || isStopped);

  const step = nextStep({ busy, isConnected, isElsewhere });
  if (step === "go") {
    return (
      <>
        {stopped && (
          <StateBox follow kind="stopped" title={isStopped && error.note ? "Stopped here" : "Nothing was sent"}>
            {stopped}
          </StateBox>
        )}
        {children}
      </>
    );
  }
  return (
    <>
      {step === "connect" ? (
        <NetworkNote title="Connect your wallet first">{stopped || DISCONNECTED}</NetworkNote>
      ) : (
        <NetworkNote isAsking={isAsking} problem={problem}>
          {stopped || `Your wallet is on ${network}. This needs Optimism.`}
        </NetworkNote>
      )}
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
