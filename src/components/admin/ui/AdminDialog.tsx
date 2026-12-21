"use client";

import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

const SIZES = {
  sm: "md:max-w-md",
  md: "md:max-w-lg",
  lg: "md:max-w-2xl",
  xl: "md:max-w-4xl",
} as const;

export type AdminDialogProps = {
  /** Opens the dialog (rendered asChild): a Button. Omit when controlled. */
  trigger?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** The body. Scrolls on its own; header and footer stay put. */
  children?: ReactNode;
  /** Pinned under the body. Pass an <ActionBar>; it stacks full width on phones. */
  footer?: ReactNode;
  /** Width from `md` up. Below `md` it is always a full-width bottom sheet. */
  size?: keyof typeof SIZES;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Hide the corner X (e.g. while a mutation is pending). */
  hideClose?: boolean;
  /**
   * Where focus goes when it closes. Radix returns it to the trigger; when the
   * dialog was a picker, call `event.preventDefault()` and focus the next
   * thing the operator needs (the field after the one they just filled).
   */
  onCloseAutoFocus?: (event: Event) => void;
  /** Where focus goes when it opens (default: the first focusable element). */
  onOpenAutoFocus?: (event: Event) => void;
  className?: string;
  bodyClassName?: string;
};

/**
 * The admin's dialog: a centred dialog from `md` up, a bottom sheet on phones,
 * with the same header / body / footer either way.
 *
 * The switch is pure CSS on ONE Radix dialog, not two components picked by a
 * media query, so there is no hydration mismatch, no flash, and an open dialog
 * survives a rotation or a resize. Motion stays inside the admin budget: the
 * sheet slides up in 250ms on the drawer curve, the dialog fades and zooms
 * from 95% in 200ms (the shadcn default), and reduced motion collapses both
 * through the admin stylesheet's global rule.
 *
 * For destructive confirmations keep using ConfirmDialog (alert semantics,
 * Cancel focused first). This is for everything else: pickers, small forms,
 * detail views.
 */
export function AdminDialog({
  trigger,
  title,
  description,
  children,
  footer,
  size = "md",
  open,
  onOpenChange,
  hideClose = false,
  onCloseAutoFocus,
  onOpenAutoFocus,
  className,
  bodyClassName,
}: AdminDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogPortal>
        <DialogOverlay className="bg-black/60" />
        <DialogPrimitive.Content
          // No description: say so, rather than an sr-only copy of the title
          // that screen readers then announced twice. Radix only warns when
          // aria-describedby is left unset.
          {...(description ? {} : { "aria-describedby": undefined })}
          onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={onOpenAutoFocus}
          className={cn(
            // Shared
            "fixed z-50 flex flex-col border bg-card text-card-foreground shadow-lg outline-none",
            "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
            // Phone: bottom sheet. dvh so the iOS toolbar never hides the footer.
            "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-xl border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)]",
            "duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] data-[state=open]:duration-[250ms]",
            "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
            // md+: centred dialog. The slide classes cancel the phone slide and
            // keep the -50% translate during the zoom (as shadcn's DialogContent).
            "md:inset-auto md:left-1/2 md:top-1/2 md:max-h-[calc(100dvh-4rem)] md:w-[calc(100vw-2rem)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:pb-0",
            "md:duration-200 md:ease-[cubic-bezier(0.23,1,0.32,1)] md:data-[state=open]:duration-200",
            "md:data-[state=closed]:zoom-out-95 md:data-[state=open]:zoom-in-95",
            "md:data-[state=closed]:slide-out-to-left-1/2 md:data-[state=closed]:slide-out-to-top-[48%] md:data-[state=open]:slide-in-from-left-1/2 md:data-[state=open]:slide-in-from-top-[48%]",
            SIZES[size],
            className,
          )}
        >
          {/* Grab handle: tells a phone user this is a sheet. Decorative. */}
          <div
            aria-hidden
            className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30 md:hidden"
          />
          <div className="shrink-0 px-4 pb-3 pt-3 pr-12 md:px-5 md:pt-4">
            <DialogTitle className="text-balance text-base font-semibold leading-6">
              {title}
            </DialogTitle>
            {description ? (
              <DialogDescription className="mt-1 text-pretty text-sm text-muted-foreground">
                {description}
              </DialogDescription>
            ) : null}
          </div>
          <div
            className={cn(
              "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 md:px-5",
              bodyClassName,
            )}
          >
            {children}
          </div>
          {footer ? (
            <div className="shrink-0 border-t px-4 py-2.5 md:px-5">{footer}</div>
          ) : null}
          {hideClose ? null : (
            <DialogClose className="absolute right-3 top-3 grid size-8 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:right-3.5 md:top-3.5">
              <X className="size-4" aria-hidden />
              <span className="sr-only">Close</span>
            </DialogClose>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

/** Closes the surrounding AdminDialog / PanelOrSheet. Use asChild on a Button: a "Cancel". */
export const AdminDialogClose = DialogClose;
