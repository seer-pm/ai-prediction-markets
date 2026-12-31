import { describeError, doneBefore, errorKind } from "@/utils/errors";
import { useState, type ReactNode } from "react";
import { CheckIcon, CopyIcon } from "./icons";
import { Spin, StateBox, type StateKind } from "./StateBox";
import { Button } from "./Button";
import { TxLink } from "./TxLink";

type Tone = "info" | "working" | "success" | "warn" | "error";

const KINDS: Record<Tone, StateKind> = { info: "info", working: "working", success: "done", warn: "warn", error: "failed" };

interface PanelProps {
  tone?: Tone;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** A notice inside a page or a dialog, as a StateBox */
export const Panel = ({ tone = "info", ...rest }: PanelProps) => <StateBox kind={KINDS[tone]} {...rest} />;

interface ErrorPanelProps {
  title?: string;
  error: unknown;
  onDismiss?: () => void;
  /** Asks for it again: for what was read, never for what was sent */
  onRetry?: () => unknown;
  isRetrying?: boolean;
  /** Where the money is while nothing was sent: "in your wallet" */
  money?: string;
  /** Part of a run of several transactions: a No ends the run, and what came before it stays done */
  isRun?: boolean;
  className?: string;
  follow?: boolean;
}

/**
 * Renders a thrown error as: one plain-language sentence, then what to do
 * about it, then the untouched provider text behind a disclosure. A No in the wallet and a
 * transaction that is not confirmed yet are no failures, and do not look like one.
 */
export function ErrorPanel({
  title: failure, error, onDismiss, onRetry, isRetrying, money, isRun, className, follow,
}: ErrorPanelProps) {
  const kind = errorKind(error);
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const { headline, recovery, raw: text, hash } = describeError(error);
  // "Deposit failed" would be wrong over one that can still go through
  const done = doneBefore(error);
  const stopped = isRun ? "The run stopped" : done ? "Stopped here" : "Nothing was sent";
  const title = kind === "unknown" ? undefined : kind === "stopped" ? stopped : failure;
  const after =
    kind !== "stopped"
      ? recovery
      : isRun
        ? "Nothing more was sent. What this run holds is in your trade wallet."
        : (done ?? (money && `Your money is still ${money}.`));
  const raw = kind === "stopped" ? undefined : text;

  const copyRaw = async () => {
    if (!raw) return;
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable — the text is on screen anyway */
    }
  };

  return (
    <StateBox
      kind={kind}
      title={title ?? headline}
      className={className}
      follow={follow}
      actions={
        onRetry && (
          <Button size="sm" variant="primary" disabled={isRetrying} onClick={() => void onRetry()}>
            {isRetrying && <Spin />}
            Try again
          </Button>
        )
      }
      aside={
        onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="st-box-x"
            aria-label="Dismiss"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )
      }
    >
      {[title && headline, after].filter(Boolean).join(" ")} {hash && <TxLink hash={hash} />}

      {raw && raw !== headline && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="cursor-pointer text-body text-ink-3 underline underline-offset-2 transition-colors hover:text-ink"
            aria-expanded={showRaw}
          >
            {showRaw ? "Hide technical details" : "Show technical details"}
          </button>

          {showRaw && (
            <div className="relative mt-2">
              <pre className="max-h-40 overflow-auto rounded-md border border-rule bg-surface p-3 pr-9 font-mono text-micro leading-relaxed whitespace-pre-wrap text-ink-2">
                {raw}
              </pre>
              <button
                type="button"
                onClick={copyRaw}
                className="absolute top-1.5 right-1.5 cursor-pointer rounded-sm border border-rule bg-surface p-1.5 text-ink-3 transition-colors hover:text-ink"
                aria-label="Copy technical details"
              >
                {copied ? <CheckIcon width={12} height={12} /> : <CopyIcon width={12} height={12} />}
              </button>
            </div>
          )}
        </div>
      )}
    </StateBox>
  );
}
