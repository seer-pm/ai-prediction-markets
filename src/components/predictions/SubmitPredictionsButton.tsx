import { NetworkNote } from "@/components/OptimismAction";
import { Button, StateBox, Tooltip } from "@/components/ui";
import { useSentTxStore } from "@/stores/sentTxStore";
import {
  toastSubmitFailed,
  toastSubmitted,
  useSubmitPredictions,
  type LeaderboardSubmission,
} from "@/hooks/useSubmitPredictions";
import { useOtherNetwork } from "@/hooks/useOtherNetwork";
import { getErrorHeadline } from "@/utils/errors";
import { isWalletStop } from "@/utils/walletGuard";
import { useState } from "react";
import { useAccount } from "wagmi";

const EXPLANATION =
  "Sign your loaded predictions and save them for the leaderboard Score, without trading. " +
  "Submitting again replaces your predictions on every market that has no answer yet.";

interface SubmitPredictionsButtonProps {
  submission: LeaderboardSubmission;
  /** Predictions are loaded, so an empty `legs` means none of them name a market here. */
  hasPredictions: boolean;
}

/**
 * Leaderboard submission on its own, with no trade.
 *
 * The "Leaderboard submit" switch in the trade dialog only fires when a run starts, and a run is
 * blocked once the market already sits on every prediction. Someone who has already traded, or who
 * trades from a bot and only wants a Score, still needs a way to send the numbers in.
 *
 * Only the connected wallet signs, so the Score lands on that wallet's row, folded with its trade
 * executor. It needs no trade wallet.
 */
export function SubmitPredictionsButton({ submission, hasPredictions }: SubmitPredictionsButtonProps) {
  const { address: account } = useAccount();
  const { sign, send } = useSubmitPredictions();
  const [isPending, setIsPending] = useState(false);
  const { isElsewhere, network, problem, isAsking, askToSwitch, label } = useOtherNetwork();
  const asking = useSentTxStore((s) => s.asking);
  const [ended, setEnded] = useState<{ kind: "done" | "stopped" | "failed"; title: string; text: string }>();

  const disabledReason = !account
    ? "Connect a wallet to sign your predictions."
    : !hasPredictions
      ? "Upload a predictions CSV first."
      : submission.legs.length === 0
        ? "None of your predictions name a market in this contest."
        : undefined;

  const submit = async () => {
    setIsPending(true);
    setEnded(undefined);
    try {
      // A failed signature is almost always a declined prompt, and the wallet library's own error
      // for that is a wall of text. Same wording as the trade dialog's switch.
      const signed = await sign(submission).catch((error) => {
        if (isWalletStop(error)) throw error;
        return null;
      });
      if (!signed) {
        setEnded({
          kind: "stopped",
          title: "Nothing was submitted",
          text: "You did not sign in your wallet. Press the button to try again.",
        });
        return;
      }
      toastSubmitted(await send(signed));
      setEnded({
        kind: "done",
        title: "Your predictions are submitted",
        text: "They count for the leaderboard Score. No money moved.",
      });
    } catch (error) {
      setEnded({ kind: "failed", title: "Your predictions were not submitted", text: getErrorHeadline(error) });
      toastSubmitFailed(error);
    } finally {
      setIsPending(false);
    }
  };

  // Only once there is something to send: until then nothing here needs a network
  if (isElsewhere && !disabledReason && !isPending) {
    return (
      <div className="dp-net-act">
        <NetworkNote isAsking={isAsking} problem={problem}>
          {`Your wallet is on ${network}. Submitting your predictions needs Optimism.`}
        </NetworkNote>
        <Button size="sm" onClick={() => void askToSwitch()}>
          {label}
        </Button>
      </div>
    );
  }

  const button = (
    <Button
      size="sm"
      onClick={() => void submit()}
      loading={isPending}
      disabled={!!disabledReason}
      disabledReason={disabledReason}
    >
      Submit predictions
    </Button>
  );

  return (
    <>
      {disabledReason || isPending ? button : <Tooltip content={EXPLANATION}>{button}</Tooltip>}
      {isPending && (asking === "sign" ? (
        <StateBox follow kind="asks" title="Sign in your wallet">
          Open your wallet and approve the request. A signature is free and moves no money.
        </StateBox>
      ) : (
        <StateBox kind="working" title="Submitting your predictions">Keep this page open.</StateBox>
      ))}
      {ended && !isPending && (
        <StateBox follow kind={ended.kind} title={ended.title}>
          {ended.text}
        </StateBox>
      )}
    </>
  );
}
