"use client";
import {
  addDaysToKey,
  addMonthsToKey,
  calendarDateToDayKey,
  dayKeyToCalendarDate,
  endOfMonthKey,
  formatDayKey,
  istToday,
  startOfMonthKey,
  type IstDayKey,
} from "@/lib/datetime";

import { trpc } from "@/app/_trpc/client";
import { ActionBar, ConfirmDialog, DangerButton } from "@/components/admin/ui";
import { Calendar } from "@/components/ui/calendar";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { Ban, LockOpen } from "lucide-react";
import { useState } from "react";
import toast from "react-hot-toast";
import InfoColorRepresentationContainer from "../block-schedule/InfoColorRepresentationContainer";

const CLOSED_DAY = "text-danger line-through";
const BUSY_DAY = "text-muted-foreground line-through";

function daysInRange(from: IstDayKey, to: IstDayKey): number {
  const ms =
    dayKeyToCalendarDate(to).getTime() - dayKeyToCalendarDate(from).getTime();
  return Math.round(ms / 86_400_000) + 1;
}

export default function BlockMultipleSchedulesCalender() {
  // Two months side by side from sm; one on a phone, where two stack into a
  // screen and a half and push the Close / Reopen buttons out of reach. The
  // query below still covers both months, so paging forward is instant.
  const twoMonths = useMediaQuery("(min-width: 640px)", { defaultValue: true });
  const [date, setDate] = useState<{
    from: IstDayKey;
    to: IstDayKey;
  }>({
    from: istToday(),
    to: addDaysToKey(istToday(), 10),
  });

  const [visibleMonths, setVisibleMonths] = useState<{
    startMonth: string;
    endMonth: string;
  }>({
    startMonth: startOfMonthKey(istToday()),
    endMonth: endOfMonthKey(addMonthsToKey(istToday(), 1)),
  });

  // trpc Infinite query logic
  const { fetch, refetch } =
    trpc.useUtils().admin.schedule.getBlockedSchedulesByDateRangeQuery;

  const { data: ScheduleDays, isLoading } =
    trpc.admin.schedule.getBlockedSchedulesByDateRangeQuery.useQuery({
      fromDate: visibleMonths.startMonth,
      toDate: visibleMonths.endMonth,
    });

  // Month change handler
  async function handleMonthChange(month: Date) {
    setVisibleMonths({
      startMonth: calendarDateToDayKey(month),
      endMonth: endOfMonthKey(addMonthsToKey(calendarDateToDayKey(month), 1)),
    });

    fetch({
      fromDate: visibleMonths.startMonth,
      toDate: visibleMonths.endMonth,
    });
  }

  const { mutateAsync: unBlock } =
    trpc.admin.schedule.unBlockScheduleByDateRange.useMutation({
      onMutate() {
        toast.loading("Reopening days");
      },
      onSuccess() {
        refetch({
          fromDate: visibleMonths.startMonth,
          toDate: visibleMonths.endMonth,
        });
        toast.dismiss();
        toast.success("Days reopened.");
      },
      onError(error) {
        toast.dismiss();
        toast.error(error.message);
      },
    });
  // trpc Mutation
  const { mutateAsync } =
    trpc.admin.schedule.blockScheduleByDateRange.useMutation({
      onMutate() {
        toast.loading("Closing days");
      },
      onSuccess() {
        refetch({
          fromDate: visibleMonths.startMonth,
          toDate: visibleMonths.endMonth,
        });
        toast.dismiss();
        toast.success("Days closed.");
      },
      onError(error) {
        toast.dismiss();
        toast.error(error.message);
      },
    });

  // Mutation handler. A promise keeps the confirm open until the server answers.
  function handleMutation() {
    return mutateAsync({ fromDate: date.from, toDate: date.to });
  }

  const rangeLabel =
    date.from === date.to
      ? formatDayKey(date.from, "dateLongWeekday")
      : `${formatDayKey(date.from, "dateLong")} to ${formatDayKey(date.to, "dateLong")}`;
  const count = daysInRange(date.from, date.to);
  const countLabel = `${count} ${count === 1 ? "day" : "days"}`;

  return (
    <div className="space-y-4" aria-busy={isLoading || undefined}>
      <Calendar
        initialFocus
        mode="range"
        // Day keys become the cells the operator sees, not UTC midnights
        // (`new Date(key)`), which land on the previous day west of UTC.
        defaultMonth={dayKeyToCalendarDate(date.from)}
        selected={{
          from: dayKeyToCalendarDate(date.from),
          to: dayKeyToCalendarDate(date.to),
        }}
        className={cn(
          "rounded-md border p-2 transition-opacity duration-150",
          isLoading && "opacity-60",
        )}
        onSelect={(selectedDate) => {
          setDate((prev) => {
            let to =
              selectedDate?.to &&
              prev.to === calendarDateToDayKey(selectedDate?.to)
                ? prev.to
                : selectedDate?.to
                  ? calendarDateToDayKey(selectedDate?.to)
                  : prev.to;

            let from =
              selectedDate?.from &&
              prev.from === calendarDateToDayKey(selectedDate?.from)
                ? prev.from
                : selectedDate?.from
                  ? calendarDateToDayKey(selectedDate?.from)
                  : prev.from;

            return {
              to,
              from,
            };
          });
        }}
        numberOfMonths={twoMonths ? 2 : 1}
        onMonthChange={handleMonthChange}
        disabled={(date) => {
          let currDate = new Date();
          let isPastDate = date < currDate;
          let isDisabledDate = ScheduleDays
            ? ScheduleDays?.availableDates.includes(calendarDateToDayKey(date))
            : false;
          return isPastDate || isDisabledDate;
        }}
        components={{
          DayContent(props) {
            const key = calendarDateToDayKey(props.date);
            const isBlocked = ScheduleDays?.blockedDates.some(
              (day: string) => day === key,
            );
            const isAvailable = ScheduleDays?.availableDates.some(
              (day: string) => day === key,
            );
            return (
              <span
                className={cn({
                  [CLOSED_DAY]: isBlocked,
                  [BUSY_DAY]: isAvailable,
                })}
              >
                {props.date.getDate()}
                {isBlocked ? <span className="sr-only">, closed</span> : null}
                {isAvailable ? (
                  <span className="sr-only">, has a departure</span>
                ) : null}
              </span>
            );
          },
        }}
      />

      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <InfoColorRepresentationContainer
          sampleClassName={CLOSED_DAY}
          description="Closed"
        />
        <InfoColorRepresentationContainer
          sampleClassName={BUSY_DAY}
          description="Has a departure, can't be closed"
        />
        {isLoading ? (
          <span className="text-sm text-muted-foreground">
            Loading closed days
          </span>
        ) : null}
      </div>

      <p className="text-sm">
        <span className="text-muted-foreground">Selected: </span>
        <span className="font-medium tabular-nums">{rangeLabel}</span>
        <span className="text-muted-foreground"> ({countLabel})</span>
      </p>

      {/* The dialog's job is closing days, so Close is the primary slot:
          last in the row, first on a phone. Both still confirm first. */}
      <ActionBar
        secondary={
          <ConfirmDialog
            trigger={
              <DangerButton type="button" className="gap-1.5">
                <LockOpen className="size-4" aria-hidden />
                Reopen days
              </DangerButton>
            }
            title={`Reopen ${rangeLabel}?`}
            description={`Their closures are removed, so the ${countLabel} can be booked and scheduled again. Every day in the range must already be closed.`}
            confirmLabel={`Reopen ${countLabel}`}
            pendingLabel="Reopening"
            onConfirm={() => unBlock({ fromDate: date.from, toDate: date.to })}
          />
        }
        primary={
          <ConfirmDialog
            trigger={
              <DangerButton type="button" className="gap-1.5">
                <Ban className="size-4" aria-hidden />
                Close days
              </DangerButton>
            }
            title={`Close ${rangeLabel}?`}
            description={`Nothing can be booked or scheduled on these ${countLabel} until you reopen them. Refused if any of them has a departure.`}
            confirmLabel={`Close ${countLabel}`}
            pendingLabel="Closing"
            onConfirm={handleMutation}
          />
        }
      />
    </div>
  );
}
