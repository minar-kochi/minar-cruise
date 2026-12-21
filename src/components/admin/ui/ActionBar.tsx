// Server-safe: no hooks. Buttons are whatever the caller passes.
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type ActionBarProps = {
  /** The ONE safe primary action (submit, save, add). Right-most inline; top when stacked. */
  primary?: ReactNode;
  /** Cancel, Back, Preview, Clear... Sits just before the primary. */
  secondary?: ReactNode;
  /**
   * A destructive trigger (a `DangerButton`). Pushed to the far left inline so a
   * thumb aiming for the primary never lands on it; bottom-most when stacked.
   */
  destructive?: ReactNode;
  /**
   * `inline` (default): one row, end-aligned, from `sm` up; below `sm` every
   * button goes full width, primary on top.
   * `stack`: always full width, primary on top. For narrow panels, sidebars,
   * sheets: anywhere the row would otherwise wrap into ragged lines.
   */
  layout?: "inline" | "stack";
  /**
   * With `inline`: stack again from this breakpoint up. For a panel that is
   * full width on small screens but becomes a narrow side column on wide ones
   * (the schedule composer is a 22rem column from `lg`).
   */
  stackFrom?: "lg" | "xl";
  /** Hairline above and top padding: closing a form or panel that has no footer. */
  divider?: boolean;
  className?: string;
};

// Each slot is its own group so several secondary buttons keep their order
// and gap, and every direct child (Button, Link, trigger) gets the width rule.
const GROUP_STACK = "flex flex-col-reverse gap-2 [&>*]:w-full";
const GROUP_INLINE =
  "flex flex-col-reverse gap-2 [&>*]:w-full sm:flex-row sm:items-center sm:[&>*]:w-auto";
// Static strings so Tailwind sees them. They undo the sm: row rules above.
const RESTACK = {
  lg: {
    bar: "lg:flex-col-reverse lg:items-stretch",
    group: "lg:flex-col-reverse lg:items-stretch lg:[&>*]:w-full",
    destructive: "lg:mr-0",
  },
  xl: {
    bar: "xl:flex-col-reverse xl:items-stretch",
    group: "xl:flex-col-reverse xl:items-stretch xl:[&>*]:w-full",
    destructive: "xl:mr-0",
  },
} as const;

/**
 * The one way to lay out a row of buttons in the admin.
 *
 * Order is fixed by slot, not by the caller's JSX: destructive, secondary,
 * primary, left to right. On phones (and in `stack`) the column is reversed,
 * so the primary is first, where the thumb is, and the destructive action is
 * last. That is `flex-col-reverse`, the same trick shadcn's DialogFooter uses;
 * the DOM order stays destructive -> primary.
 *
 * Use it for form footers, section footers, dialog/sheet footers and panel
 * actions. Long settings forms use `SaveBar` instead (sticky, with status).
 */
export function ActionBar({
  primary,
  secondary,
  destructive,
  layout = "inline",
  stackFrom,
  divider = false,
  className,
}: ActionBarProps) {
  const stack = layout === "stack";
  const restack = !stack && stackFrom ? RESTACK[stackFrom] : null;
  const group = cn(stack ? GROUP_STACK : GROUP_INLINE, restack?.group);
  return (
    <div
      data-layout={layout}
      className={cn(
        "flex flex-col-reverse gap-2",
        !stack && "sm:flex-row sm:items-center sm:justify-end",
        restack?.bar,
        divider && "border-t pt-3",
        className,
      )}
    >
      {destructive ? (
        <div className={cn(group, !stack && "sm:mr-auto", restack?.destructive)}>
          {destructive}
        </div>
      ) : null}
      {secondary ? <div className={group}>{secondary}</div> : null}
      {primary ? <div className={group}>{primary}</div> : null}
    </div>
  );
}
