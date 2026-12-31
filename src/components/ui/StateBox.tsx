import { cn } from "@/utils/cn";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * - working: the app or the network is busy, nothing to do for the reader
 * - asks: the wallet shows a request right now
 * - needs: the reader has to do something first, and nothing is running
 * - done / stopped (nothing was sent) / failed / unknown (sent, no answer yet)
 * - warn: nothing failed, but read this first
 * - info: only to know, nothing is under way
 */
export type StateKind =
  | "working"
  | "asks"
  | "needs"
  | "done"
  | "stopped"
  | "failed"
  | "unknown"
  | "warn"
  | "info";

/** The app's one turning ring. As large as the text beside it, unless `className` says otherwise. */
export const Spin = ({ className }: { className?: string }) => (
  <span className={cn("st-spin", className)} aria-hidden="true" />
);

const PATHS: Record<Exclude<StateKind, "working">, ReactNode> = {
  asks: (
    <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H17v3M4 8.5v8A2.5 2.5 0 0 0 6.5 19H20V9H6.5A2.5 2.5 0 0 1 4 8.5M16 14h.01" />
  ),
  needs: (
    <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H17v3M4 8.5v8A2.5 2.5 0 0 0 6.5 19H20V9H6.5A2.5 2.5 0 0 1 4 8.5M16 14h.01" />
  ),
  done: <path d="M20 6 9 17l-5-5" />,
  stopped: <path d="M6 12h12" />,
  failed: <path d="M12 6v7M12 17.5h.01" />,
  unknown: <path d="M12 7v5l3 2" />,
  warn: <path d="M12 4 3 20h18ZM12 10v4M12 17h.01" />,
  info: <path d="M12 11v6M12 7h.01" />,
};

/**
 * What is happening right now, in a box of its own beside the button that was pressed: what it is in bold, then
 * what it means for the reader. Riskline shows the same states with the same box (its components/StateBox.tsx).
 */
export const StateBox = ({ kind, title, step, children, actions, aside, className, follow }: {
  kind: StateKind;
  title: ReactNode;
  /** "Step 2 of 3" */
  step?: string;
  children?: ReactNode;
  actions?: ReactNode;
  /** In the box's corner: the cross that puts it away */
  aside?: ReactNode;
  className?: string;
  /** Comes into view by itself: for what follows a press */
  follow?: boolean;
}) => {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (follow) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [follow, kind, title]);
  return (
    <div
      ref={box}
      className={cn("st-box", `is-${kind}`, className)}
      role={kind === "failed" || kind === "warn" ? "alert" : kind === "info" ? undefined : "status"}
    >
      <span className="st-box-icon" aria-hidden="true">
        {kind === "working" || kind === "asks" ? <Spin /> : null}
        {kind === "working" ? null : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
            {PATHS[kind]}
          </svg>
        )}
      </span>
      <div className="st-box-body">
        {step ? <p className="st-box-step">{step}</p> : null}
        <p className="st-box-h">{title}</p>
        {children ? <div className="st-box-p">{children}</div> : null}
        {actions ? <div className="st-box-act">{actions}</div> : null}
      </div>
      {aside}
    </div>
  );
};

/** A short wait inside a text or a field. It shows nothing for the first moment, so a quick answer never blinks. */
export const Wait = ({ children, className }: {
  children: ReactNode;
  className?: string;
}) => (
  <span className={cn("st-wait", className)} role="status">
    <Spin />
    {children}
  </span>
);

/** What could not be read, and the way to ask again. Never a zero or a dash in its place. */
export const Unread = ({ children, onRetry, isRetrying, className }: {
  children: ReactNode;
  onRetry: () => unknown;
  isRetrying?: boolean;
  className?: string;
}) => (
  <span className={cn("st-unread", className)} role="alert">
    {children}{" "}
    <button type="button" disabled={isRetrying} onClick={() => onRetry()}>
      {isRetrying ? <Spin /> : null}
      Try again
    </button>
  </span>
);

/** The steps of something that takes more than one, with what is done, what runs now and what is still to come */
export const StepList = ({ steps }: {
  steps: {
    key: string;
    title: string;
    note?: ReactNode;
    state: "done" | "now" | "todo";
  }[];
}) => (
  <ol className="st-steps">
    {steps.map(({ key, title, note, state }, index) => (
      <li
        key={key}
        className={`is-${state}`}
        aria-current={state === "now" ? "step" : undefined}
      >
        <span className="st-steps-n" aria-hidden="true">
          {state === "done" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              {PATHS.done}
            </svg>
          ) : (
            index + 1
          )}
        </span>
        <span>
          <b>
            {title}
            {state === "done" ? <span className="sr-only"> (done)</span> : null}
          </b>
          {note ? <small>{note}</small> : null}
        </span>
      </li>
    ))}
  </ol>
);
