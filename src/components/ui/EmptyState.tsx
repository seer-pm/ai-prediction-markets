import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** Dashed frame — use when the area itself is a drop target. */
  dashed?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * An empty screen is an invitation to act, so every one of these carries the
 * next step. The tables used to render `null` at zero rows, leaving a blank
 * page with no explanation.
 */
export function EmptyState({
  title,
  description,
  actions,
  dashed = false,
  className,
  children,
}: EmptyStateProps) {
  return (
    <div
      className={cn("ef-empty", dashed && "rn-drop", className)}
    >
      <div>
        <p className="ef-empty-title">{title}</p>
        {description && <p>{description}</p>}
      </div>
      {children}
      {actions && <div className="dp-empty-actions">{actions}</div>}
    </div>
  );
}
