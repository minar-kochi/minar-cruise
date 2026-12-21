"use client";

import { trpc } from "@/app/_trpc/client";
import { formatPaise } from "@/components/admin/booking/money";
import type { TSelectableSchedule } from "@/db/data/dto/bookingLink";
import {
  addDaysToKey,
  dayKeyOfDateColumn,
  formatDayKey,
  formatIstRange,
  istToday,
  type IstDayKey,
} from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";
import { forwardRef } from "react";

/**
 * One query for the whole page. The inline quick-pick in step 1 and the full
 * picker dialog both call this with the same input, so React Query serves them
 * from one cache entry: opening the dialog after the page has loaded costs no
 * request and shows no skeleton.
 */
export const SELECTABLE_SCHEDULES_INPUT = { limit: 50 } as const;

export function useSelectableSchedules(enabled = true) {
  const query = trpc.admin.bookingLink.getSelectableSchedules.useInfiniteQuery(
    SELECTABLE_SCHEDULES_INPUT,
    {
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      enabled,
      staleTime: 30 * 1000,
    },
  );
  const schedules = query.data?.pages.flatMap((p) => p.schedules) ?? [];
  return { ...query, schedules };
}

/** Below this many seats the count turns amber: worth saying on the call. */
export const LOW_SEATS = 10;

/** "Today", "Tomorrow", or the weekday date. Read on a call, relative wins. */
export function sailingDayLabel(key: IstDayKey, today = istToday()): string {
  if (key === today) return "Today";
  if (key === addDaysToKey(today, 1)) return "Tomorrow";
  return formatDayKey(key, "dateLongWeekday");
}

export function scheduleDayKey(schedule: TSelectableSchedule): IstDayKey {
  return dayKeyOfDateColumn(schedule.day);
}

export function SeatsLeft({
  seatsLeft,
  className,
}: {
  seatsLeft: number;
  className?: string;
}) {
  const full = seatsLeft <= 0;
  const low = !full && seatsLeft < LOW_SEATS;
  return (
    <span
      className={cn(
        "tabular-nums",
        full
          ? "font-medium text-danger"
          : low
            ? "font-medium text-warning-text"
            : "text-muted-foreground",
        className,
      )}
    >
      {full ? "Full" : `${seatsLeft} ${seatsLeft === 1 ? "seat" : "seats"} left`}
    </span>
  );
}

/**
 * One sailing as a tappable row: time range (with the "(+1)" day roll) first,
 * because that is what the customer on the phone asks about, then the package,
 * then seats and the adult fare on the right.
 *
 * Rendered inside a divided list, never as its own bordered box. A full
 * sailing stays visible but disabled, so the operator can say "that one is
 * sold out" instead of wondering where it went.
 */
export const ScheduleOption = forwardRef<
  HTMLButtonElement,
  {
    schedule: TSelectableSchedule;
    selected?: boolean;
    /** Prefix the day (quick-pick list); the dialog shows it as a group heading. */
    showDay?: boolean;
    today?: IstDayKey;
    onSelect: (schedule: TSelectableSchedule) => void;
  }
>(function ScheduleOption(
  { schedule, selected = false, showDay = false, today, onSelect },
  ref,
) {
  const soldOut = schedule.seatsLeft <= 0;
  const title = schedule.Package?.title ?? "Untitled package";
  const range = formatIstRange(schedule.startsAt, schedule.endsAt);
  const day = sailingDayLabel(scheduleDayKey(schedule), today);

  return (
    <button
      ref={ref}
      type="button"
      disabled={soldOut}
      aria-pressed={selected}
      onClick={() => onSelect(schedule)}
      className={cn(
        "flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150 sm:px-4",
        "focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        soldOut
          ? "cursor-not-allowed text-muted-foreground"
          : "hover:bg-accent/60",
        selected && "bg-brand-subtle hover:bg-brand-subtle",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium tabular-nums">
          {showDay ? (
            <span className={cn(!selected && "text-muted-foreground")}>
              {day},{" "}
            </span>
          ) : null}
          {range}
        </span>
        <span
          className={cn(
            "mt-0.5 block truncate text-[0.8125rem] leading-5",
            selected ? "text-brand-subtle-foreground" : "text-muted-foreground",
          )}
        >
          {title}
        </span>
      </span>

      <span className="flex shrink-0 flex-col items-end gap-0.5 text-right text-[0.8125rem] leading-5">
        <SeatsLeft seatsLeft={schedule.seatsLeft} />
        <span className="tabular-nums text-muted-foreground">
          {formatPaise(schedule.Package?.adultPrice ?? 0)}
          <span className="sr-only"> per adult</span>
          <span aria-hidden> / adult</span>
        </span>
      </span>

      <span
        aria-hidden
        className={cn(
          "grid size-5 shrink-0 place-items-center rounded-full",
          selected ? "bg-primary text-primary-foreground" : "invisible",
        )}
      >
        <Check className="size-3.5" />
      </span>
    </button>
  );
});
