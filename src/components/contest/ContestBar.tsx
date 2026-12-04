import { Button, Card } from "@/components/ui";
import { TrashIcon, UploadIcon } from "@/components/ui/icons";
import { useRunRequestStore } from "@/stores/runRequestStore";
import { collateral } from "@/utils/constants";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useContest } from "./contestState";

interface ContestBarProps {
  predictionCount: number;
  onUpload: () => void;
  onClear?: () => void;
  /** Contest-specific trade actions, already gated by wallet readiness. */
  actions?: ReactNode;
}

function PredictionCount({ count }: { count: number }) {
  return count > 0 ? (
    <>
      <span className="font-mono font-medium text-ink">{count}</span>{" "}
      {count === 1 ? "prediction" : "predictions"} loaded
    </>
  ) : (
    "No predictions loaded"
  );
}

/**
 * The contest's run actions: the file on the left of the flow, the trade actions after it.
 *
 * Inside the workspace it renders into the right-hand rail, the place InfoFi gives its trade panel
 * (Deep trades a whole file in one run rather than one outcome at a time, so the rail holds the
 * run's actions, not a single-outcome ticket). Elsewhere it stays an inline bar.
 */
export function ContestBar({ predictionCount, onUpload, onClear, actions }: ContestBarProps) {
  const { rail, contestId, finished } = useContest();
  const hasPredictions = predictionCount > 0;

  // The Run page asked for this contest's upload dialog. Consumed on arrival so it fires once.
  const uploadFor = useRunRequestStore((s) => s.uploadFor);
  const clearUpload = useRunRequestStore((s) => s.clearUpload);
  useEffect(() => {
    if (!contestId || uploadFor !== contestId) return;
    clearUpload();
    onUpload();
  }, [contestId, uploadFor, clearUpload, onUpload]);

  const fileActions = (
    <>
      <Button size="sm" onClick={onUpload} iconLeft={<UploadIcon />}>
        {hasPredictions ? "Replace file" : "Upload predictions"}
      </Button>
      {hasPredictions && onClear && (
        <Button size="sm" variant="ghost" onClick={onClear} iconLeft={<TrashIcon />}>
          Clear
        </Button>
      )}
    </>
  );

  if (rail) {
    return createPortal(
      <section className="grid gap-4 rounded-lg bg-surface p-5 shadow-card" aria-label="Your run">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lede font-medium">{finished ? "Your positions" : "Your run"}</h2>
          <span className="inline-flex items-center gap-1.5 text-label text-ink-3">
            {collateral.symbol}
            <span aria-hidden>·</span>
            <span aria-hidden className="size-1.5 rounded-full bg-chain-op" />
            OP Mainnet
          </span>
        </div>

        <div className="grid gap-2.5 rounded-md bg-sunken p-3">
          <p className="text-body text-ink-3">
            <PredictionCount count={predictionCount} />
          </p>
          <div className="flex flex-wrap gap-2">{fileActions}</div>
        </div>

        {/* `empty:hidden` because `actions` is a fragment whose children gate themselves: on a
            finished contest with nothing to redeem every one renders false. Reversed so the
            primary action, which callers pass last, leads the stack. */}
        {actions && (
          <div className="flex flex-col-reverse gap-2 empty:hidden [&_button]:w-full">
            {actions}
          </div>
        )}
      </section>,
      rail,
    );
  }

  return (
    <Card className="flex flex-col gap-4 !px-6 !py-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-body text-ink-3">
          <PredictionCount count={predictionCount} />
        </span>
        {fileActions}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-3 empty:hidden">{actions}</div>
      )}
    </Card>
  );
}
