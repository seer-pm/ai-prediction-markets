import { cn } from "@/utils/cn";

export interface Segment {
  id: string;
  label: string;
}

interface SegmentedControlProps {
  segments: Segment[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
  size?: "sm" | "md";
  /** Drops the control's own tray, for a parent that draws one around it and more besides. */
  bare?: boolean;
}

/** Two or three mutually exclusive modes, e.g. Supply / Withdraw. */
export function SegmentedControl({
  segments,
  value,
  onChange,
  className,
  size = "md",
  bare = false,
}: SegmentedControlProps) {
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex items-center gap-0.5",
        !bare && "rounded-full bg-sunken p-[3px]",
        className,
      )}
    >
      {segments.map((segment) => {
        const active = segment.id === value;
        return (
          <button
            key={segment.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(segment.id)}
            className={cn(
              "cursor-pointer rounded-full font-medium transition-colors",
              size === "sm" ? "h-8 px-3 text-body" : "h-[34px] px-4 text-body",
              active ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink",
            )}
          >
            {segment.label}
          </button>
        );
      })}
    </div>
  );
}
