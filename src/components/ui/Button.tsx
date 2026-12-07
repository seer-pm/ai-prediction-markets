import { cn } from "@/utils/cn";
import React, { forwardRef } from "react";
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

// The winner's buttons (InfoFi, EF kit core.css): .ef-btn pills. Deep's "secondary" is the kit's
// everyday neutral pill; danger and success are Deep additions in deep-app.css on the same base.
const VARIANTS: Record<Variant, string> = {
  primary: "ef-btn--primary",
  secondary: "ef-btn--neutral",
  ghost: "ef-btn--ghost",
  danger: "dp-btn--danger",
  success: "dp-btn--success",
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
        "ef-btn ef-btn--pill",
        VARIANTS[variant],
        size === "sm" && "ef-btn--sm",
        fullWidth && "ef-btn--block",
        loading && "is-loading",
        className,
      )}
      {...rest}
    >
      {loading ? null : iconLeft}
      {children}
      {iconRight}
    </button>
  );

  if (inert && disabledReason) {
    return <Tooltip content={disabledReason}>{button}</Tooltip>;
  }

  return button;
});
