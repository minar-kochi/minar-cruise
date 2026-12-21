"use client";

import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { useEffect, useState, type ReactNode } from "react";
import { AdminDialog } from "./AdminDialog";

const QUERY = { md: "(min-width: 768px)", lg: "(min-width: 1024px)" } as const;
const INLINE_FROM = { md: "hidden md:block", lg: "hidden lg:block" } as const;
const TRIGGER_BELOW = { md: "md:hidden", lg: "lg:hidden" } as const;

export type PanelOrSheetContext = {
  /** true inside the phone sheet: drop your own AdminSection frame, use ActionBar layout="stack". */
  inSheet: boolean;
  /** Closes the sheet (no-op inline). Call it after a successful save. */
  close: () => void;
};

export type PanelOrSheetProps = {
  /** What a phone user taps to open the panel: a full-width Button, usually. */
  trigger: ReactNode;
  /** Sheet title on phones. Inline, the panel shows its own heading. */
  title: ReactNode;
  description?: ReactNode;
  /** The panel. A function receives { inSheet, close } so it can adapt. */
  children: ReactNode | ((ctx: PanelOrSheetContext) => ReactNode);
  /** Sheet footer on phones (an <ActionBar layout="stack">). Inline, put actions in the panel. */
  footer?: ReactNode | ((ctx: PanelOrSheetContext) => ReactNode);
  /** Inline from this breakpoint up; trigger + sheet below it. Default `lg`. */
  breakpoint?: keyof typeof QUERY;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
};

/**
 * "Open this panel in a sheet on phones": a side panel (the Add a departure
 * composer, a filter panel) shown inline on wide screens, and as one button
 * that opens the same panel in a bottom sheet below `breakpoint`.
 *
 * Visibility is CSS first (no flash on load), and the panel is MOUNTED in one
 * place only once the media query settles, so its field ids never exist twice.
 * Server render and first paint assume desktop: the inline copy is present but
 * `display: none` on phones until the effect unmounts it.
 */
export function PanelOrSheet({
  trigger,
  title,
  description,
  children,
  footer,
  breakpoint = "lg",
  open: controlledOpen,
  onOpenChange,
  className,
}: PanelOrSheetProps) {
  const isWide = useMediaQuery(QUERY[breakpoint], {
    defaultValue: true,
    initializeWithValue: false,
  });
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  // Rotating a tablet to landscape moves the panel inline: close the sheet.
  useEffect(() => {
    if (isWide && open) setOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWide]);

  const render = (
    slot: ReactNode | ((ctx: PanelOrSheetContext) => ReactNode),
    ctx: PanelOrSheetContext,
  ) => (typeof slot === "function" ? slot(ctx) : slot);

  const inline: PanelOrSheetContext = { inSheet: false, close: () => {} };
  const sheet: PanelOrSheetContext = { inSheet: true, close: () => setOpen(false) };

  return (
    <>
      {isWide ? (
        <div className={cn(INLINE_FROM[breakpoint], className)}>
          {render(children, inline)}
        </div>
      ) : null}
      <div className={TRIGGER_BELOW[breakpoint]}>
        <AdminDialog
          open={open}
          onOpenChange={setOpen}
          trigger={trigger}
          title={title}
          description={description}
          footer={footer ? render(footer, sheet) : undefined}
        >
          {!isWide ? render(children, sheet) : null}
        </AdminDialog>
      </div>
    </>
  );
}
