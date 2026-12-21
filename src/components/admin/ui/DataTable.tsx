// Server-safe: no hooks. Rows are plain <tr>s the caller renders.
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { MobileCardSkeleton } from "./MobileCard";
import {
  forwardRef,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  type TdHTMLAttributes,
} from "react";

type Align = "left" | "center" | "right";
type Breakpoint = "sm" | "md" | "lg";

const HIDE_BELOW: Record<Breakpoint, string> = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
};
// Card mode: cards below the breakpoint, the table from it up.
const CARDS_ONLY_BELOW: Record<Breakpoint, string> = {
  sm: "sm:hidden",
  md: "md:hidden",
  lg: "lg:hidden",
};
const TABLE_FROM: Record<Breakpoint, string> = {
  sm: "hidden sm:block",
  md: "hidden md:block",
  lg: "hidden lg:block",
};
const ALIGN: Record<Align, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

export type DataColumn = {
  /** Stable key; also used for the skeleton cells. */
  key: string;
  header: ReactNode;
  align?: Align;
  /** Hide the column under this breakpoint. Pass the same value to its DataCells. */
  hideBelow?: Breakpoint;
  /** Fixed width class, e.g. "w-28". */
  className?: string;
  /** Screen-reader-only header (for an actions column whose header is blank). */
  srOnly?: boolean;
};

export type DataTableProps = {
  columns: DataColumn[];
  /** DataRow elements. Ignored while loading, errored or empty. */
  children?: ReactNode;
  isLoading?: boolean;
  skeletonRows?: number;
  /** Rendered in place of the rows when not loading and `isEmpty`. Use <EmptyState>. */
  empty?: ReactNode;
  isEmpty?: boolean;
  /** Rendered in place of the rows when set. Use <ErrorState>. */
  error?: ReactNode;
  /** Filters / search / actions above the table, inside the same frame. */
  toolbar?: ReactNode;
  /** Below the table, e.g. a "Load more" button. */
  footer?: ReactNode;
  /**
   * Cap the height at md+ and scroll inside, so the header stays pinned while
   * rows scroll. Off: the table grows with the page (header not sticky).
   */
  bounded?: boolean;
  caption?: string;
  /**
   * Phone rendering: `MobileCard`s (or `CardGroup`s of them) shown INSTEAD of
   * the table below `cardsBelow`. Loading, empty and error states apply to
   * both; toolbar and footer are shared. Render the same rows twice, once as
   * DataRow children and once as cards; CSS shows one.
   */
  cards?: ReactNode;
  /** Where the table takes over from the cards. Default `md`. */
  cardsBelow?: Breakpoint;
  className?: string;
  /**
   * The element the table rows scroll in (with `bounded`), and the cards'
   * <ul>. For virtualised lists, which need to know what scrolls and where the
   * cards start; nothing else needs them.
   */
  scrollRef?: Ref<HTMLDivElement>;
  cardsRef?: Ref<HTMLUListElement>;
};

/**
 * Frame, header and body states for every admin list. Dense 40px rows, sticky
 * header, horizontal scroll on narrow screens, skeleton rows while loading.
 */
export function DataTable({
  columns,
  children,
  isLoading = false,
  skeletonRows = 5,
  empty,
  isEmpty = false,
  error,
  toolbar,
  footer,
  bounded = true,
  caption,
  cards,
  cardsBelow = "md",
  className,
  scrollRef,
  cardsRef,
}: DataTableProps) {
  const fullRow = (content: ReactNode) => (
    <tr>
      <td colSpan={columns.length} className="p-0">
        {content}
      </td>
    </tr>
  );

  let body: ReactNode;
  if (error) body = fullRow(error);
  else if (isLoading)
    body = Array.from({ length: skeletonRows }, (_, r) => (
      <tr key={r} className="border-b last:border-0">
        {columns.map((col, c) => (
          <td
            key={col.key}
            className={cn("h-10 px-3", col.hideBelow && HIDE_BELOW[col.hideBelow])}
          >
            <Skeleton
              className={cn(
                "h-3.5",
                // Vary widths so the placeholder reads as text, not a grid.
                ["w-3/4", "w-1/2", "w-2/3", "w-2/5"][(r + c) % 4],
                col.align === "right" && "ml-auto",
                col.align === "center" && "mx-auto",
              )}
            />
          </td>
        ))}
      </tr>
    ));
  else if (isEmpty) body = fullRow(empty);
  else body = children;

  const hasCards = cards !== undefined;
  let cardBody: ReactNode = null;
  if (hasCards) {
    if (error) cardBody = <li>{error}</li>;
    else if (isLoading) cardBody = <MobileCardSkeleton count={skeletonRows} />;
    else if (isEmpty) cardBody = <li>{empty}</li>;
    else cardBody = cards;
  }

  return (
    <div
      className={cn(
        // clip, not hidden: overflow-hidden would make this frame the scroll
        // container and stop CardGroup headings from sticking to the page.
        "overflow-clip rounded-lg border bg-card text-card-foreground",
        className,
      )}
    >
      {toolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
          {toolbar}
        </div>
      ) : null}
      {hasCards ? (
        <ul
          ref={cardsRef}
          role="list"
          aria-label={caption}
          aria-busy={isLoading || undefined}
          className={cn("divide-y", CARDS_ONLY_BELOW[cardsBelow])}
        >
          {cardBody}
        </ul>
      ) : null}
      <div
        ref={scrollRef}
        className={cn(
          "overflow-auto overscroll-x-contain",
          bounded && "md:max-h-[calc(100dvh-14rem)]",
          hasCards && TABLE_FROM[cardsBelow],
        )}
      >
        <table
          className="w-full caption-bottom border-collapse text-sm"
          aria-busy={isLoading || undefined}
        >
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          {/* Inset shadow, not border: a collapsed border scrolls away from a sticky header. */}
          <thead className="sticky top-0 z-10 bg-muted shadow-[inset_0_-1px_0_hsl(var(--border))]">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={cn(
                    "h-9 whitespace-nowrap px-3 text-xs font-medium text-muted-foreground",
                    ALIGN[col.align ?? "left"],
                    col.hideBelow && HIDE_BELOW[col.hideBelow],
                    col.className,
                  )}
                >
                  {col.srOnly ? (
                    <span className="sr-only">{col.header}</span>
                  ) : (
                    col.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>
      {footer ? (
        <div className="flex justify-center border-t px-3 py-2">{footer}</div>
      ) : null}
    </div>
  );
}

// forwardRef so a virtualised list can measure each row's real height.
export const DataRow = forwardRef<
  HTMLTableRowElement,
  HTMLAttributes<HTMLTableRowElement> & { selected?: boolean; "data-index"?: number }
>(function DataRow({ className, selected, ...props }, ref) {
  return (
    <tr
      ref={ref}
      data-selected={selected || undefined}
      className={cn(
        "border-b transition-colors duration-150 last:border-0 hover:bg-muted/50",
        "data-[selected]:bg-brand-subtle",
        className,
      )}
      {...props}
    />
  );
});

export function DataCell({
  className,
  align = "left",
  hideBelow,
  numeric,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement> & {
  align?: Align;
  hideBelow?: Breakpoint;
  /** Right-aligned tabular figures (money, counts). */
  numeric?: boolean;
}) {
  return (
    <td
      className={cn(
        "h-10 px-3 py-2 align-middle",
        ALIGN[numeric ? "right" : align],
        numeric && "tabular-nums",
        hideBelow && HIDE_BELOW[hideBelow],
        className,
      )}
      {...props}
    />
  );
}
