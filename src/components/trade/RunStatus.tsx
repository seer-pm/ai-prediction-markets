import { WalletAsks } from "@/components/TxStatus";
import { ErrorPanel, StateBox } from "@/components/ui";
import { useAfter } from "@/utils/useAfter";
import type { TxProgressState } from "@/hooks/useTxProgress";
import { useSentTx } from "@/stores/sentTxStore";
import type { TxPhase } from "@/types";
import { TX_PHASE_LABELS, type RunStatus as Status } from "@/utils/txPhases";
import { isWalletStop } from "@/utils/walletGuard";

/** The longest a batch is waited for before it is asked after again (lib/toastify) */
const SLOW_MS = 60_000;

/**
 * Of a run of several transactions, above its window's buttons: which step it is at, and whether the wallet or the
 * run has to act. RunLedger lists every step. `isSigning`: the leaderboard signature that comes before the run.
 */
export function RunStatus({
  status, phases, progress, error, title, isSigning = false, onDismiss,
}: {
  status: Status;
  phases: TxPhase[];
  progress: TxProgressState;
  error: unknown;
  /** Of a failure */
  title: string;
  isSigning?: boolean;
  onDismiss: () => void;
}) {
  const { asking } = useSentTx(isSigning ? "predictions" : "run");
  const { current } = progress;
  const isSlow = useAfter(SLOW_MS, current);

  if (isSigning)
    return asking ? (
      <WalletAsks asking={asking} what="It is for your predictions on the leaderboard. The run starts after it." />
    ) : (
      <StateBox kind="working" title="Preparing your signature">
        Your wallet asks you to sign in a moment.
      </StateBox>
    );
  if (status === "failed" && !isWalletStop(error))
    return <ErrorPanel follow isRun title={title} error={error} onDismiss={onDismiss} />;
  if (status !== "running") return null;

  const index = current ? phases.indexOf(current.phase) : -1;
  const step = index < 0 ? undefined : `Step ${index + 1} of ${phases.length}`;
  if (asking) return <WalletAsks asking={asking} step={step} what={current?.label} />;
  return (
    <StateBox kind="working" step={step} title={current ? TX_PHASE_LABELS[current.phase] : "Starting the run"}>
      {isSlow
        ? "This step takes longer than usual. What this run holds is in your trade wallet. Keep this page open."
        : "There is nothing to do for you now. Keep this page open."}
    </StateBox>
  );
}
