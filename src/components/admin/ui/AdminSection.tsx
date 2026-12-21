import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type AdminSectionProps = {
  title?: ReactNode;
  description?: ReactNode;
  /** Small, section-scoped actions (e.g. "Add row"). Never the page's primary action. */
  actions?: ReactNode;
  /** Under the content, after a hairline: pass an <ActionBar> (a section's own save). */
  footer?: ReactNode;
  /** Drop the padding around the content (a DataTable fills the section edge to edge). */
  flush?: boolean;
  className?: string;
  contentClassName?: string;
  children?: ReactNode;
  id?: string;
};

/**
 * The one surface in the admin. A bordered white panel on the grey page with a
 * compact header. Never nest one inside another: inside a section, group with
 * spacing or a `divide-y`, not another box.
 */
export function AdminSection({
  title,
  description,
  actions,
  footer,
  flush = false,
  className,
  contentClassName,
  children,
  id,
}: AdminSectionProps) {
  const hasHeader = Boolean(title || description || actions);
  return (
    <section
      id={id}
      aria-labelledby={id && title ? `${id}-title` : undefined}
      className={cn(
        "rounded-lg border bg-card text-card-foreground shadow-[0_1px_2px_hsl(240_10%_10%/0.04)]",
        className,
      )}
    >
      {hasHeader ? (
        // Same rule as the page header: actions right of the title from sm,
        // wrapped under the description on phones.
        // 16px sides, 12px top (ui/layout.tsx): a compact heading, not a banner.
        <header className="flex flex-col gap-2 px-4 pb-3 pt-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            {title ? (
              <h2
                id={id ? `${id}-title` : undefined}
                className="text-base font-semibold leading-6"
              >
                {title}
              </h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 max-w-prose text-pretty text-sm text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? (
            <div className="flex flex-wrap items-center gap-2 sm:-my-1 sm:shrink-0">
              {actions}
            </div>
          ) : null}
        </header>
      ) : null}
      <div
        className={cn(
          !flush && "px-4 pb-4",
          !flush && !hasHeader && "pt-4",
          contentClassName,
        )}
      >
        {children}
      </div>
      {footer ? (
        <footer className="border-t px-4 py-2.5">
          {footer}
        </footer>
      ) : null}
    </section>
  );
}
