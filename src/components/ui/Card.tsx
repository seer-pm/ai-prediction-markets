import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

interface CardProps {
  children: ReactNode;
  className?: string;
  /** Removes the body padding — use when the card holds a full-bleed table. */
  flush?: boolean;
}

/** The winner's surface card (.ef-panel), at the padding its product cards use. */
export function Card({ children, className, flush = false }: CardProps) {
  return (
    <section
      className={cn("ef-panel dp-panel", flush && "dp-panel--flush", className)}
    >
      {children}
    </section>
  );
}

interface CardHeaderProps {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function CardHeader({ title, eyebrow, description, actions, className }: CardHeaderProps) {
  return (
    <div
      className={cn("dp-panel-head", className)}
    >
      <div className="min-w-0">
        {eyebrow && <p className="ef-label dp-panel-eyebrow">{eyebrow}</p>}
        <h2 className="dp-panel-title">{title}</h2>
        {description && <p className="dp-panel-desc">{description}</p>}
      </div>
      {actions && <div className="dp-panel-actions">{actions}</div>}
    </div>
  );
}

export function CardBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("dp-panel-body", className)}>{children}</div>;
}
