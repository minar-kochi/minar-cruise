// Server-safe: no hooks.
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

/**
 * THE admin spacing scale (docs/admin-ui.md 4). Density 7: an operations tool
 * read at a desk and on a phone at the jetty, so nothing is spaced for show.
 * The shared blocks (AdminPage, AdminSection, FormField, DataTable, MobileCard,
 * CardGroup, EmptyState, SaveBar, ActionBar, AdminDialog) already use these
 * values; screens only reach for the layout classes below and should not add
 * their own padding or gaps on top.
 *
 *   page gutter      12px phone / 16px sm / 20px lg   (admin layout)
 *   page top         12px phone / 16px sm
 *   header -> body   16px
 *   section gap      16px                              stack
 *   section padding  16px; header 12px top            AdminSection
 *   field rhythm     16px between fields               fields / pair
 *   label -> control 6px; help/error 4px under it      FormField
 *   table            36px header, 40px rows, 12px cells
 *   card list        10px x 16px per MobileCard, hairlines between
 */
export const ADMIN_SPACE = {
  /** Between sections (or any blocks) on a page. 16px. */
  stack: "space-y-4",
  /** Between fields or field groups inside a section. 16px. */
  fields: "space-y-4",
  /** Two short fields side by side from `sm`. */
  pair: "grid gap-4 sm:grid-cols-2",
  /** Three short fields: two from `sm`, three from `lg`. */
  trio: "grid gap-4 sm:grid-cols-2 lg:grid-cols-3",
} as const;

/**
 * Short fields in a row: two from `sm` (a pair), or three from `lg`. Use it
 * when the fields are short (numbers, times, a code); a long text field keeps
 * the full width.
 */
export function FieldRow({
  cols = 2,
  className,
  children,
}: {
  cols?: 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(cols === 3 ? ADMIN_SPACE.trio : ADMIN_SPACE.pair, className)}>
      {children}
    </div>
  );
}

const ASIDE_WIDTH = {
  sm: "lg:grid-cols-[minmax(0,1fr)_16rem]",
  md: "lg:grid-cols-[minmax(0,1fr)_18rem]",
  lg: "lg:grid-cols-[minmax(0,1fr)_22rem]",
} as const;

/**
 * Main column plus a side column from `lg`: a form beside its summary,
 * checklist, help or preview. Below `lg` the side column follows the main one
 * (or leads, with `asideFirst`), so a wide screen uses its width and a phone
 * gets one column. The side column sticks under the admin header.
 *
 * The side column must hold something that already exists on the screen
 * (a summary of the form, its preview, its rules), never filler.
 */
export function PageSplit({
  aside,
  asideWidth = "md",
  asideFirst = false,
  sticky = true,
  className,
  asideClassName,
  children,
}: {
  aside: ReactNode;
  asideWidth?: keyof typeof ASIDE_WIDTH;
  /** Put the side column above the main one below `lg`. */
  asideFirst?: boolean;
  sticky?: boolean;
  className?: string;
  asideClassName?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid gap-4 lg:items-start",
        ASIDE_WIDTH[asideWidth],
        className,
      )}
    >
      <div className={cn("min-w-0", ADMIN_SPACE.stack)}>{children}</div>
      <aside
        className={cn(
          "min-w-0",
          ADMIN_SPACE.stack,
          asideFirst && "-order-1 lg:order-none",
          sticky && "lg:sticky lg:top-16",
          asideClassName,
        )}
      >
        {aside}
      </aside>
    </div>
  );
}
