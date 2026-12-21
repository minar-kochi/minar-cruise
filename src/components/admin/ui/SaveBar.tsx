"use client";

import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";
import { forwardRef, type ReactNode } from "react";
import { FormError } from "./FormField";

export type SubmitButtonProps = ButtonProps & {
  pending?: boolean;
  /** Shown with a spinner while pending, e.g. "Saving". Defaults to the label. */
  pendingLabel?: ReactNode;
};

/**
 * A button that owns its pending state: disabled, spinner, present-tense label.
 * Width never jumps between states because the spinner replaces nothing.
 */
export const SubmitButton = forwardRef<HTMLButtonElement, SubmitButtonProps>(
  ({ pending = false, pendingLabel, disabled, children, type, ...props }, ref) => (
    <Button
      ref={ref}
      type={type ?? "submit"}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      {...props}
    >
      {pending ? (
        <>
          <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
          {pendingLabel ?? children}
        </>
      ) : (
        children
      )}
    </Button>
  ),
);
SubmitButton.displayName = "SubmitButton";

export type SaveBarProps = {
  pending: boolean;
  /** true: "Unsaved changes". false: "All changes saved". undefined: no status text. */
  dirty?: boolean;
  /** Form-level error, shown above the bar and announced. */
  error?: ReactNode;
  label?: ReactNode;
  pendingLabel?: ReactNode;
  /** Omit for a submit button inside a <form>. */
  onSave?: () => void;
  /** e.g. a "Discard" ghost button, a "Preview" outline button. Before the save. */
  secondary?: ReactNode;
  /** Replaces the dirty/saved text on the left (e.g. a Draft/Published select). */
  status?: ReactNode;
  /** Disable the save button (nothing to save yet). `pending` disables it anyway. */
  disabled?: boolean;
  className?: string;
};

/**
 * The bottom of every settings-style form: status on the left, save on the
 * right, pinned to the bottom of the viewport while the form is taller than
 * the screen so saving never needs a scroll.
 */
export function SaveBar({
  pending,
  dirty,
  error,
  label = "Save changes",
  pendingLabel = "Saving",
  onSave,
  secondary,
  status,
  disabled,
  className,
}: SaveBarProps) {
  return (
    <div
      className={cn(
        // Clears the iOS home indicator; viewport-fit=cover makes it non-zero.
        "sticky bottom-0 z-20 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2",
        className,
      )}
    >
      <FormError className="mb-2">{error}</FormError>
      {/* Buttons stay in one compact row even on phones: the bar is sticky and
          must not eat the screen. A long status (a select) wraps above them. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2 shadow-[0_-4px_16px_-8px_hsl(240_10%_10%/0.12)]">
        <div
          className="min-w-0 text-sm text-muted-foreground"
          // Announce the saved/unsaved text; never a control passed as status.
          aria-live={status === undefined ? "polite" : undefined}
        >
          {status !== undefined ? (
            status
          ) : dirty === true ? (
            <span className="font-medium text-foreground">Unsaved changes</span>
          ) : dirty === false ? (
            <span className="truncate">All changes saved</span>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {secondary}
          <SubmitButton
            type={onSave ? "button" : "submit"}
            onClick={onSave}
            pending={pending}
            pendingLabel={pendingLabel}
            disabled={disabled}
          >
            {label}
          </SubmitButton>
        </div>
      </div>
    </div>
  );
}
