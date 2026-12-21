import { cn } from "@/lib/utils";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * The page container. ONE width per page, applied to the header and the
 * content together, so the back link, the title, the tabs and every section
 * share one left edge. Pages are left-aligned against the sidebar (never
 * centred), so that edge is also the same from page to page.
 */
export const ADMIN_PAGE_WIDTHS = {
  /** Single-column forms and settings that have nothing to put beside them. */
  form: "max-w-3xl",
  /**
   * A form with a side column (summary, checklist, preview), a wide editor, a
   * document preview. The booking link generator and the package editor.
   */
  default: "max-w-6xl",
  /** Every list, table, timetable, gallery and dashboard. All tables share it. */
  full: "max-w-[90rem]",
} as const;

export type AdminPageWidth = keyof typeof ADMIN_PAGE_WIDTHS;

export type AdminPageProps = {
  title: ReactNode;
  /** Sits right of the title on the same line (a StatusBadge). Wraps under it when long. */
  badge?: ReactNode;
  description?: ReactNode;
  /**
   * The page's actions: at most ONE primary (`Button` default variant), last.
   * Top-aligned with the title row; below `sm` they wrap under the description.
   */
  actions?: ReactNode;
  /** A "back to parent list" link rendered above the title. */
  back?: { href: string; label: string };
  /** Required: every page picks form / default / full (docs/admin-ui.md 4). */
  width: AdminPageWidth;
  className?: string;
  children?: ReactNode;
};

/**
 * Every admin screen starts with this.
 *
 * Header rule, identical everywhere: title (+ badge) and description on the
 * left; actions on the right, their first row centred on the 40px title row
 * (not on the whole title + description block, which drifts with copy length).
 * On phones the actions wrap below the description, left-aligned.
 *
 * Server-safe: no hooks, usable from server and client pages alike.
 */
export function AdminPage({
  title,
  badge,
  description,
  actions,
  back,
  width,
  className,
  children,
}: AdminPageProps) {
  return (
    <div
      className={cn(
        // Spacing scale (ui/layout.tsx): the layout owns the side gutter, this
        // owns the top (12/16px) and a bottom that clears the last control.
        "w-full pb-10 pt-3 sm:pt-4",
        ADMIN_PAGE_WIDTHS[width],
        className,
      )}
    >
      <header className="mb-4">
        {back ? (
          <Link
            href={back.href}
            className="-ml-1 mb-1 inline-flex min-h-6 items-center gap-0.5 rounded-sm px-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft className="size-4" aria-hidden />
            {back.label}
          </Link>
        ) : null}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
          <div className="min-w-0 flex-1">
            {/* min-h-10 = the height of a default Button, so a one-line title
                and the action row share a centre line. */}
            <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="min-w-0 text-balance text-xl font-semibold leading-7 tracking-tight sm:text-2xl sm:leading-8">
                {title}
              </h1>
              {badge}
            </div>
            {description ? (
              <p className="mt-0.5 max-w-prose text-pretty text-sm text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? (
            <div className="flex min-h-10 flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
              {actions}
            </div>
          ) : null}
        </div>
      </header>
      {children}
    </div>
  );
}
