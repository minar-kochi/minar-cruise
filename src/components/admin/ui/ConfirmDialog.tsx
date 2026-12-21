"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";
import { forwardRef, useState, type ReactNode } from "react";

/**
 * The resting look of anything that deletes, cancels, blocks or moves data:
 * an outline in the danger hue. Never the solid brand red, so a destructive
 * trigger can never be mistaken for the page's primary action. The solid
 * danger fill appears only on the confirm button inside ConfirmDialog.
 */
export const DangerButton = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant: _variant, ...props }, ref) => (
    <Button
      ref={ref}
      variant="outline"
      className={cn(
        "border-danger/40 text-danger hover:border-danger/60 hover:bg-danger-subtle hover:text-danger focus-visible:ring-destructive",
        className,
      )}
      {...props}
    />
  ),
);
DangerButton.displayName = "DangerButton";

export type ConfirmDialogProps = {
  /** The element that opens the dialog (rendered asChild). Usually a <DangerButton>. */
  trigger?: ReactNode;
  /** A question naming the object: "Delete the 18:30 sunset cruise on 12 Oct?" */
  title: ReactNode;
  /** The consequence, including what cannot be undone. */
  description?: ReactNode;
  /** Extra body: a summary of what is affected (booking count, guest names...). */
  children?: ReactNode;
  /** Verb + object, never "OK" / "Confirm": "Delete departure". */
  confirmLabel: string;
  pendingLabel?: string;
  cancelLabel?: string;
  /** "destructive" (default) fills the confirm button in the danger hue. */
  tone?: "destructive" | "default";
  /**
   * Return a promise (e.g. tRPC `mutateAsync`) to keep the dialog open with a
   * spinner until it settles; it closes on success and stays open on failure so
   * the operator can retry. A sync function closes the dialog immediately.
   */
  onConfirm: () => unknown;
  /** External pending flag, for when the caller uses `mutate` + controlled `open`. */
  pending?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function ConfirmDialog({
  trigger,
  title,
  description,
  children,
  confirmLabel,
  pendingLabel,
  cancelLabel = "Cancel",
  tone = "destructive",
  onConfirm,
  pending: externalPending = false,
  open: controlledOpen,
  onOpenChange,
}: ConfirmDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const pending = running || externalPending;

  function setOpen(next: boolean) {
    // Never let an in-flight action be dismissed out from under the operator.
    if (!next && pending) return;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  async function handleConfirm() {
    const result = onConfirm();
    if (result instanceof Promise) {
      setRunning(true);
      try {
        await result;
        setRunning(false);
        setOpen(false);
      } catch {
        // The caller's onError shows the message; keep the dialog for a retry.
        setRunning(false);
      }
    } else if (!externalPending) {
      setOpen(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {trigger ? <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger> : null}
      <AlertDialogContent className="max-w-md gap-5">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-balance text-base font-semibold">
            {title}
          </AlertDialogTitle>
          {description ? (
            <AlertDialogDescription className="text-pretty">
              {description}
            </AlertDialogDescription>
          ) : null}
        </AlertDialogHeader>
        {children ? <div className="text-sm">{children}</div> : null}
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          {/* Radix focuses Cancel first: Enter on open never destroys anything. */}
          <AlertDialogCancel disabled={pending} className="mt-0">
            {cancelLabel}
          </AlertDialogCancel>
          <Button
            type="button"
            variant={tone === "destructive" ? "destructive" : "default"}
            disabled={pending}
            onClick={handleConfirm}
          >
            {pending ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
                {pendingLabel ?? confirmLabel}
              </>
            ) : (
              confirmLabel
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
