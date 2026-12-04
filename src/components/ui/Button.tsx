import { cn } from "@/utils/cn";
import React, { forwardRef } from "react";
import { Spinner } from "./Spinner";
import { Tooltip } from "./Tooltip";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";
type Size = "sm" | "md" | "lg";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  /**
   * Why the button can't be used right now. Shown on hover and focus and read
   * by screen readers, and the button stays focusable so the reason is
   * actually reachable. Previously six ORed conditions disabled the execute
   * button and surfaced none of them.
   */
  disabledReason?: string;
  fullWidth?: boolean;
  iconLeft?: React.ReactNode;
  iconRight?: React.ReactNode;
}

// The kit's buttons (InfoFi): pills, a solid violet primary, a white pill with a hairline ring for
// the everyday secondary, tinted fills for the rest. No borders; the ring is a shadow token.
const VARIANTS: Record<Variant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover",
  secondary: "bg-surface text-ink shadow-card hover:shadow-card-hover hover:bg-sunken",
  ghost: "bg-transparent text-ink-3 hover:bg-sunken hover:text-ink",
  danger: "bg-short-bg text-short hover:brightness-95",
  success: "bg-long text-on-long hover:bg-long-hover",
};

const SIZES: Record<Size, string> = {
  sm: "h-9 gap-1.5 px-4 text-data",
  md: "h-11 gap-2 px-5 text-body",
  lg: "h-12 gap-2 px-6 text-lede",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    loading = false,
    disabled = false,
    disabledReason,
    fullWidth = false,
    iconLeft,
    iconRight,
    className,
    children,
    onClick,
    type = "button",
    ...rest
  },
  ref,
) {
  const inert = disabled || loading;
  // With a reason to show, stay focusable and block the action instead of
  // going `disabled`, which would make the explanation unreachable.
  const softDisabled = inert && !!disabledReason && !loading;

  const button = (
    <button
      ref={ref}
      type={type}
      disabled={inert && !softDisabled}
      aria-disabled={inert || undefined}
      aria-busy={loading || undefined}
      onClick={(event) => {
        if (inert) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onClick?.(event);
      }}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center rounded-full font-medium whitespace-nowrap transition-[background-color,color,box-shadow,scale] active:scale-[.97]",
        "disabled:shadow-none aria-disabled:shadow-none disabled:active:scale-100 aria-disabled:active:scale-100",
        "disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45",
        VARIANTS[variant],
        SIZES[size],
        fullWidth && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size={size === "sm" ? 14 : 16} /> : iconLeft}
      {children}
      {iconRight}
    </button>
  );

  if (inert && disabledReason) {
    return <Tooltip content={disabledReason}>{button}</Tooltip>;
  }

  return button;
});
