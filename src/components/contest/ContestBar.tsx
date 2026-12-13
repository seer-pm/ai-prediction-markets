import { Button, Card } from "@/components/ui";
import { ExportWeightsButton } from "./ExportWeightsButton";
import { TrashIcon, UploadIcon } from "@/components/ui/icons";
import { useRunRequestStore } from "@/stores/runRequestStore";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useContest } from "./contestState";

interface ContestBarProps {
  predictionCount: number;
  onUpload: () => void;
  onClear?: () => void;
  /** Contest-specific trade actions, already gated by wallet readiness. */
  actions?: ReactNode;
  /** Said right above those actions (`OldPricesNotice`) */
  notice?: ReactNode;
  /** Downloads the market's current prices as a CSV (it sat on the positions table the page no longer shows) */
  onExport?: () => void;
  exportDisabled?: boolean;
  exportLabel?: string;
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
export function ContestBar({
  predictionCount,
  onUpload,
  onClear,
  actions,
  notice,
  onExport,
  exportDisabled,
  exportLabel,
}: ContestBarProps) {
  const { rail, contestId } = useContest();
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
        <Button
          size="sm"
          variant="ghost"
          onClick={onClear}
          iconLeft={<TrashIcon />}
        >
          Clear
        </Button>
      )}
    </>
  );

  if (rail) {
    // Inside the winner's trade card (.if-trade; the contest page draws its head): the run's file
    // and actions in its label / button styles.
    return createPortal(
      <>
        <p className="if-trade-label">Your predictions</p>
        <div className="dp-run-file">
          <p className="dp-run-count">
            <PredictionCount count={predictionCount} />
          </p>
          <div className="dp-run-file-acts">{fileActions}</div>
        </div>
        {notice}
        {/* `empty:hidden`: `actions` is a fragment whose children gate themselves; on a finished
            contest with nothing to redeem every one renders false. Reversed so the primary
            action, which callers pass last, leads the stack. */}
        {actions && <div className="dp-run-acts">{actions}</div>}
        {onExport && (
          <div className="dp-run-export">
            <ExportWeightsButton onClick={onExport} disabled={exportDisabled} label={exportLabel} />
          </div>
        )}
      </>,
      rail,
    );
  }

  return (
    <>
    {notice}
    <Card className="flex flex-col gap-4 !px-6 !py-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-body text-ink-3">
          <PredictionCount count={predictionCount} />
        </span>
        {fileActions}
      </div>

      {(actions || onExport) && (
        <div className="flex flex-wrap items-center gap-3 empty:hidden">
          {actions}
          {onExport && <ExportWeightsButton onClick={onExport} disabled={exportDisabled} label={exportLabel} />}
        </div>
      )}
    </Card>
    </>
  );
}
