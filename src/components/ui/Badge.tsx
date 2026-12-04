import { cn } from "@/utils/cn";
import type { ReactNode } from "react";

type Tone = "neutral" | "long" | "short" | "quiet";

const TONES: Record<Tone, string> = {
  neutral: "bg-sunken text-ink-3",
  long: "bg-long-bg text-long",
  short: "bg-short-bg text-short",
  quiet: "bg-transparent text-ink-4",
};

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1.5 rounded-sm px-2 text-label font-medium whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Live/idle marker. Teal only ever means "positive direction", which here is a
 * contest still accepting trades.
 */
export function StatusDot({
  tone = "long",
  pulse = false,
  className,
}: {
  tone?: "long" | "short" | "muted";
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        tone === "long" && "bg-long",
        tone === "short" && "bg-short",
        tone === "muted" && "bg-ink-4",
        pulse && "animate-pulse",
        className,
      )}
    />
  );
}
