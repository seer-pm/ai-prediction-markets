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
      className={cn("ef-tabs dp-seg", bare && "dp-seg--bare", size === "sm" && "dp-seg--sm", className)}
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
            className="t-tab dp-seg-tab"
          >
            {segment.label}
          </button>
        );
      })}
    </div>
  );
}
