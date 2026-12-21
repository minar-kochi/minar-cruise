// Server-safe: no hooks. `onClick` can only be passed from a client component.
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { forwardRef, type ReactNode } from "react";

// The title element is stretched over the whole card with ::after, so the
// card is one big tap target while `menu` / `actions` (z-10) stay separately
// clickable. The focus ring is drawn on that ::after, i.e. around the card.
const STRETCH =
  "text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring";

export type MobileCardProps = {
  /** First line, medium weight. The whole card links/clicks through it. */
  title: ReactNode;
  /** Muted lines under the title: date, guest, phone. One string or node per line. */
  meta?: ReactNode[];
  /** Top-right: a StatusBadge / ToneBadge. */
  status?: ReactNode;
  /** Right-aligned under the status: the row's number (total, seats left). Tabular. */
  value?: ReactNode;
  /** One ghost icon button (usually a DropdownMenu trigger) at the top-right edge. */
  menu?: ReactNode;
  /** A row of small buttons under the content (size="sm"). Keep it to two. */
  actions?: ReactNode;
  /** Makes the whole card a link. */
  href?: string;
  /** Makes the whole card a button. Ignored when `href` is set. */
  onClick?: () => void;
  /** Accessible name for the link/button when `title` alone is ambiguous. */
  label?: string;
  selected?: boolean;
  className?: string;
  /** Position in a virtualised list; lets the virtualiser measure this card. */
  index?: number;
};

/**
 * One row of a list rendered as a card on phones: title, meta lines, status,
 * a number, and actions. It is an <li>: put it in DataTable `cards`, in a
 * CardGroup, or in your own <ul className="divide-y">. It is NOT a bordered
 * box; the list's hairlines separate cards (never a box inside a box).
 */
// forwardRef so a virtualised list can measure each card's real height.
export const MobileCard = forwardRef<HTMLLIElement, MobileCardProps>(function MobileCard(
  {
    title,
    meta,
    status,
    value,
    menu,
    actions,
    href,
    onClick,
    label,
    selected,
    className,
    index,
  },
  ref,
) {
  const interactive = Boolean(href || onClick);
  const heading = href ? (
    <Link href={href} aria-label={label} className={STRETCH}>
      {title}
    </Link>
  ) : onClick ? (
    <button type="button" onClick={onClick} aria-label={label} className={STRETCH}>
      {title}
    </button>
  ) : (
    title
  );

  return (
    <li
      ref={ref}
      data-index={index}
      data-selected={selected || undefined}
      className={cn(
        // 10px x 16px (ui/layout.tsx): two lines of text plus padding clear
        // the 44px tap minimum without a fixed height.
        "relative min-h-12 px-4 py-2.5 data-[selected]:bg-brand-subtle",
        interactive && "transition-colors duration-150 active:bg-muted/60",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-5">{heading}</p>
          {meta?.filter(Boolean).map((line, i) => (
            <p
              key={i}
              className="mt-0.5 truncate text-[0.8125rem] leading-5 tabular-nums text-muted-foreground"
            >
              {line}
            </p>
          ))}
        </div>
        {status || value ? (
          <div className="flex shrink-0 flex-col items-end gap-1">
            {status}
            {value ? (
              <span className="text-sm font-medium tabular-nums">{value}</span>
            ) : null}
          </div>
        ) : null}
        {menu ? <div className="relative z-10 -my-1 -mr-2 shrink-0">{menu}</div> : null}
      </div>
      {actions ? (
        <div className="relative z-10 mt-2 flex flex-wrap gap-2">{actions}</div>
      ) : null}
    </li>
  );
});

/** Skeleton rows in the MobileCard shape, for DataTable's loading state. */
export function MobileCardSkeleton({ count = 5 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="flex items-start gap-3 px-4 py-2.5">
          <div className="flex-1 space-y-2">
            <Skeleton className={cn("h-4", i % 2 ? "w-1/2" : "w-2/3")} />
            <Skeleton className="h-3 w-2/5" />
          </div>
          <Skeleton className="h-5 w-16" />
        </li>
      ))}
    </>
  );
}

export type CardGroupProps = {
  /** "Mon, 12 Oct". Sticks to the top while its cards scroll under it. */
  heading: ReactNode;
  /** Right side of the heading: "3 sailings", a day total. */
  meta?: ReactNode;
  /**
   * One small action at the right edge ("Add" on that day). The heading grows
   * to 44px so it is a real tap target; render it edge to edge (`-mr-4 h-11`).
   */
  action?: ReactNode;
  /** Sticky offset class. Default `top-12` (under the 48px admin header); `top-0` inside a sheet. */
  stickyTop?: string;
  children: ReactNode;
  className?: string;
};

/**
 * A date (or any key) group of MobileCards with a sticky heading. It is an <li>
 * holding its own <ul>, so a list of groups goes straight into DataTable
 * `cards`. Build the groups with `groupRows`.
 */
export function CardGroup({
  heading,
  meta,
  action,
  stickyTop = "top-12",
  children,
  className,
}: CardGroupProps) {
  return (
    <li className={className}>
      <div
        className={cn(
          "sticky z-10 flex items-center gap-3 border-b bg-muted px-4 text-xs font-medium",
          action ? "min-h-11" : "h-8",
          stickyTop,
        )}
      >
        <span className="min-w-0 flex-1 truncate">{heading}</span>
        {meta ? (
          <span className="shrink-0 tabular-nums text-muted-foreground">{meta}</span>
        ) : null}
        {action ? <span className="flex shrink-0 self-stretch">{action}</span> : null}
      </div>
      <ul role="list" className="divide-y">
        {children}
      </ul>
    </li>
  );
}

/**
 * Group rows by key, keeping the list's order: groups come back in the order
 * their key first appears, rows inside each group in their original order. Rows
 * already sorted by day give [{ key: day, items }], one group per day.
 */
export function groupRows<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
): { key: string; items: T[] }[] {
  const groups: { key: string; items: T[] }[] = [];
  const index = new Map<string, { key: string; items: T[] }>();
  for (const row of rows) {
    const key = keyOf(row);
    let group = index.get(key);
    if (!group) {
      group = { key, items: [] };
      index.set(key, group);
      groups.push(group);
    }
    group.items.push(row);
  }
  return groups;
}
