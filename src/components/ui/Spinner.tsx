import { cn } from "@/utils/cn";

interface SpinnerProps {
  size?: number;
  className?: string;
  label?: string;
}

/** The app's one turning ring (`.st-spin`), where it stands alone and has to say itself what it means. */
export function Spinner({ size = 16, className, label }: SpinnerProps) {
  return (
    <span
      role="status"
      aria-label={label ?? "Working"}
      className={cn("st-spin", className)}
      style={{ fontSize: size }}
    />
  );
}

export default Spinner;
