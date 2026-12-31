import * as RadixDialog from "@radix-ui/react-dialog";
import { cn } from "@/utils/cn";
import { useEffect, useRef, type ReactNode } from "react";
import { XIcon } from "./icons";

/** Reown's wallet window, which opens above a dialog whose wallet dropped out */
const isWalletWindow = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest("w3m-modal");

/** A press on a message over the dialog is no press outside it */
const isToast = (target: EventTarget | null) => target instanceof Element && !!target.closest(".Toastify");

/** A dialog pulls the focus back to itself; not from the wallet window, or nothing could be typed there. */
const leaveFocusThere = (event: FocusEvent) => {
  if (isWalletWindow(event.type === "focusin" ? event.target : event.relatedTarget))
    event.stopImmediatePropagation();
};

type Size = "sm" | "md" | "lg";

// The winner's sheet (.ef-sheet, core.css: 440px), the kit's wide one (640px) and a Deep one for tables
const SIZES: Record<Size, string> = {
  sm: "",
  md: "ef-sheet--wide",
  lg: "dp-sheet--lg",
};

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Above the buttons and always in view: what is happening now, and how it ended */
  status?: ReactNode;
  size?: Size;
  /**
   * False while a multi-transaction run is in flight. The old hand-rolled
   * modal always closed on Escape and backdrop click, which orphaned a running
   * mutation behind a dismissed UI.
   */
  dismissible?: boolean;
  /** True: a press outside or Escape leaves it open, and only its own buttons close it */
  staysOpen?: boolean;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  status,
  size = "md",
  dismissible = true,
  staysOpen = false,
}: DialogProps) {
  // Radix gives the focus back to its own Trigger only, which no dialog here has: without this a keyboard
  // starts again at the top of the page
  const opener = useRef<Element | null>(null);
  const giveFocusBack = (event: Event) => {
    event.preventDefault();
    const el = opener.current;
    // Not to a field on a phone: that would open its keyboard
    if (!(el instanceof HTMLElement) || (el.matches("input, textarea") && window.matchMedia?.("(pointer: coarse)").matches)) return;
    el.focus({ preventScroll: true });
  };
  const block = (event: Event) => {
    if (!dismissible || staysOpen || isWalletWindow(event.target)) event.preventDefault();
  };
  const onOutside = (event: CustomEvent<{ originalEvent: Event }>) => {
    block(event);
    if (isToast(event.detail.originalEvent.target)) event.preventDefault();
  };
  useEffect(() => {
    if (!open) return;
    document.addEventListener("focusin", leaveFocusThere, true);
    document.addEventListener("focusout", leaveFocusThere, true);
    return () => {
      document.removeEventListener("focusin", leaveFocusThere, true);
      document.removeEventListener("focusout", leaveFocusThere, true);
    };
  }, [open]);
  // Below 1024px the Upload button sits in the winner's Trade sheet (#dp-sheet), whose ui.js closes it
  // on any Escape keydown at the document. Radix hears Escape first (a capture listener on the
  // document), so stopping it here closes only this dialog and leaves the sheet under it open, as the
  // close button and a tap on the backdrop already do.
  const onEscape = (event: KeyboardEvent) => {
    // Meant for the wallet window, when that is open above this dialog
    if (document.querySelector("w3m-modal.open")) return event.preventDefault();
    event.stopPropagation();
    block(event);
  };

  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => (next || dismissible) && onOpenChange(next)}>
      <RadixDialog.Portal>
        {/*
          No backdrop-filter here. Blurring a full-screen overlay forces the
          browser to rasterise everything beneath it — over a long table that
          shows up as a flash every time a dialog opens.
        */}
        <RadixDialog.Overlay className="ef-scrim" data-open="true" />
        <RadixDialog.Content
          onOpenAutoFocus={() => void (opener.current = document.activeElement)}
          onCloseAutoFocus={giveFocusBack}
          onEscapeKeyDown={onEscape}
          onPointerDownOutside={onOutside}
          onInteractOutside={onOutside}
          data-open="true"
          className={cn("ef-sheet dp-dialog", SIZES[size])}
        >
          <span className="ef-sheet-grab" aria-hidden="true"></span>
          <div className="ef-sheet-head">
            <RadixDialog.Title className="ef-sheet-title">{title}</RadixDialog.Title>
            {dismissible && (
              <RadixDialog.Close className="ef-btn ef-btn--icon ef-btn--ghost ef-btn--sm" aria-label="Close">
                <XIcon />
              </RadixDialog.Close>
            )}
          </div>
          {description && <RadixDialog.Description className="ef-sheet-desc">{description}</RadixDialog.Description>}

          {/* A body that renders nothing would leave an empty padded band: callers pass a falsy
              child when they have nothing to say. */}
          {children && <div className="dp-dialog-body">{children}</div>}

          {(footer || status) && (
            <div className="dp-dialog-foot">
              {status}
              {footer}
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
