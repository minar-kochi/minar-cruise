"use client";

import { AdminDialog, EmptyState, ErrorState } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { TSelectableSchedule } from "@/db/data/dto/bookingLink";
import {
  formatDayKey,
  formatIstRange,
  istToday,
  type IstDayKey,
} from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { CalendarRange, Search, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ScheduleOption,
  sailingDayLabel,
  scheduleDayKey,
  useSelectableSchedules,
} from "./ScheduleOption";

/**
 * Pick an existing schedule rather than a bare date.
 *
 * The admin manages schedules elsewhere; making them choose one here means the
 * date and its package can never disagree, and they can see how many seats are
 * actually left before quoting a customer.
 *
 * Built for a phone call: type a word of the package or the day ("sunset",
 * "sat", "12 oct") and press Enter to take the first match; arrow keys move
 * through the list. On phones this is a bottom sheet (AdminDialog).
 */
export function SelectScheduleDialog({
  open,
  onOpenChange,
  selected,
  onSelect,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selected?: TSelectableSchedule;
  onSelect: (schedule: TSelectableSchedule) => void;
  /** Where focus lands after it closes; see AdminDialog. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [query, setQuery] = useState("");
  const [packageId, setPackageId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const {
    schedules,
    isLoading,
    error,
    refetch,
    isRefetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useSelectableSchedules(open);

  const today = istToday();

  // Package filter chips, in the order packages first sail.
  const packages = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of schedules) {
      if (s.Package && !seen.has(s.Package.id)) {
        seen.set(s.Package.id, s.Package.title);
      }
    }
    return Array.from(seen, ([id, title]) => ({ id, title }));
  }, [schedules]);

  const filtered = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return schedules.filter((s) => {
      if (packageId && s.Package?.id !== packageId) return false;
      if (tokens.length === 0) return true;
      const key = scheduleDayKey(s);
      const haystack = [
        s.Package?.title ?? "",
        sailingDayLabel(key, today),
        formatDayKey(key, "dateFull"),
        formatDayKey(key, "dateLongWeekday"),
        formatIstRange(s.startsAt, s.endsAt),
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [schedules, query, packageId, today]);

  const groups = useMemo(() => {
    const out: { key: IstDayKey; items: TSelectableSchedule[] }[] = [];
    for (const s of filtered) {
      const key = scheduleDayKey(s);
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(s);
      else out.push({ key, items: [s] });
    }
    return out;
  }, [filtered]);

  const firstBookable = filtered.find((s) => s.seatsLeft > 0);
  const filtering = query.trim().length > 0 || packageId !== null;

  function pick(schedule: TSelectableSchedule) {
    onSelect(schedule);
    onOpenChange(false);
  }

  function options() {
    return Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>(
        "button[aria-pressed]:not(:disabled)",
      ) ?? [],
    );
  }

  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (firstBookable) pick(firstBookable);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      options()[0]?.focus();
    }
  }

  function onListKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = options();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    e.preventDefault();
    const next = e.key === "ArrowDown" ? at + 1 : at - 1;
    all[Math.max(0, Math.min(all.length - 1, next))]?.focus();
  }

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setQuery("");
          setPackageId(null);
        }
      }}
      size="lg"
      onCloseAutoFocus={onCloseAutoFocus}
      title="Choose a sailing"
      description="Upcoming sailings that can take a payment link, soonest first."
      // The body stops scrolling itself: the search stays put and only the
      // list below it scrolls, so the day headings can stick to its top.
      bodyClassName="flex flex-col overflow-hidden px-0 pb-0 md:px-0 md:pb-0"
    >
      <div className="shrink-0 space-y-2.5 border-b px-4 pb-3 md:px-5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Package, day or date"
            aria-label="Search sailings"
            aria-describedby="sailing-search-help"
            autoComplete="off"
            enterKeyHint="go"
            className="pl-9 pr-9"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" aria-hidden />
              <span className="sr-only">Clear search</span>
            </button>
          ) : null}
        </div>
        <p id="sailing-search-help" className="sr-only">
          Press Enter to choose the first match, or the down arrow to move into
          the list.
        </p>

        {packages.length > 1 ? (
          <div
            role="group"
            aria-label="Filter by package"
            className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 md:-mx-5 md:px-5"
          >
            <FilterChip
              active={packageId === null}
              onClick={() => setPackageId(null)}
            >
              All packages
            </FilterChip>
            {packages.map((p) => (
              <FilterChip
                key={p.id}
                active={packageId === p.id}
                onClick={() =>
                  setPackageId((cur) => (cur === p.id ? null : p.id))
                }
              >
                {p.title}
              </FilterChip>
            ))}
          </div>
        ) : null}
      </div>

      <div
        ref={listRef}
        onKeyDown={onListKeyDown}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4"
      >
        {isLoading ? (
          <div className="space-y-2 px-4 pt-3 md:px-5">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-md" />
            ))}
          </div>
        ) : error ? (
          <div className="px-4 pt-3 md:px-5">
            <ErrorState
              description={error.message}
              onRetry={() => refetch()}
              retrying={isRefetching}
            />
          </div>
        ) : schedules.length === 0 ? (
          <div className="px-4 pt-3 md:px-5">
            <EmptyState
              icon={CalendarRange}
              title="No upcoming sailings"
              description="Only open sailings with a package can take a payment link. Add one on the schedule first."
              action={
                <Button asChild variant="outline">
                  <Link href="/admin/schedule">Open schedule</Link>
                </Button>
              }
            />
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 pt-3 md:px-5">
            <EmptyState
              icon={Search}
              title="No sailing matches"
              description={
                hasNextPage
                  ? "Nothing in the sailings loaded so far. Load more to search further ahead, or clear the search."
                  : "Try the package name, a weekday or a date such as 12 oct."
              }
              action={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setQuery("");
                    setPackageId(null);
                  }}
                >
                  Clear search
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <p className="sr-only" aria-live="polite">
              {filtering
                ? `${filtered.length} ${filtered.length === 1 ? "sailing matches" : "sailings match"}`
                : ""}
            </p>
            {groups.map((group) => (
              <section key={group.key} aria-label={formatDayKey(group.key, "dateFull")}>
                <h3 className="sticky top-0 z-10 flex h-8 items-center justify-between gap-3 border-b bg-muted px-4 text-xs font-medium md:px-5">
                  <DayHeading dayKey={group.key} today={today} />
                  <span className="font-normal text-muted-foreground">
                    {group.items.length}{" "}
                    {group.items.length === 1 ? "sailing" : "sailings"}
                  </span>
                </h3>
                <ul className="divide-y">
                  {group.items.map((schedule) => (
                    <li key={schedule.id} className="md:px-2">
                      <ScheduleOption
                        schedule={schedule}
                        today={today}
                        selected={selected?.id === schedule.id}
                        onSelect={pick}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}

        {hasNextPage && !isLoading && !error ? (
          <div className="px-4 pt-2 md:px-5">
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              disabled={isFetchingNextPage}
              onClick={() => fetchNextPage()}
            >
              {isFetchingNextPage ? "Loading later sailings" : "Load later sailings"}
            </Button>
          </div>
        ) : null}
      </div>
    </AdminDialog>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-8 shrink-0 whitespace-nowrap rounded-md border px-2.5 text-[0.8125rem] font-medium transition-colors duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-primary/50 bg-brand-subtle text-brand-subtle-foreground"
          : "bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function DayHeading({ dayKey, today }: { dayKey: IstDayKey; today: IstDayKey }) {
  const label = sailingDayLabel(dayKey, today);
  const long = formatDayKey(dayKey, "dateLongWeekday");
  return (
    <span>
      {label}
      {label !== long ? (
        <span className="font-normal text-muted-foreground"> {long}</span>
      ) : null}
    </span>
  );
}
