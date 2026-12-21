"use client";
import {
  addDaysToKey,
  calendarDateToDayKey,
  dayKeyToCalendarDate,
  formatDayKey,
  istToday,
  type IstDayKey,
} from "@/lib/datetime";

import { ActionBar, AdminDialog } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import React from "react";
import { Calendar } from "@/components/ui/calendar";
import type { DateRange } from "react-day-picker";
import { Download } from "lucide-react";
import DownloadScheduleTable from "@/components/excel/DownloadScheduleButton";

interface IScheduleDownloadButton {
  className?: string;
  type: "scheduleWithBookingCount" | "scheduleWithoutBookingCount";
}

export type TDateRange = {
  from: IstDayKey;
  to: IstDayKey;
};

/**
 * Keeps the old endpoint when a click lands on one end of the range, so a
 * single click on a new day extends the range instead of clearing it.
 */
function nextRange(prev: TDateRange, selected: DateRange | undefined): TDateRange {
  const to =
    selected?.to && prev.to === calendarDateToDayKey(selected.to)
      ? prev.to
      : selected?.to
        ? calendarDateToDayKey(selected.to)
        : prev.to;
  const from =
    selected?.from && prev.from === calendarDateToDayKey(selected.from)
      ? prev.from
      : selected?.from
        ? calendarDateToDayKey(selected.from)
        : prev.from;
  return { to, from };
}

/** Download the sailings of a date range as a spreadsheet. */
export default function ScheduleDownloadButton({
  className,
  type,
}: IScheduleDownloadButton) {
  const [date, setDate] = React.useState<TDateRange>({
    from: istToday(),
    to: addDaysToKey(istToday(), 10),
  });

  // Day keys become the cells the operator sees; `new Date(key)` is UTC
  // midnight and highlights the previous day west of UTC.
  const selected = {
    from: dayKeyToCalendarDate(date.from),
    to: dayKeyToCalendarDate(date.to),
  };

  // One month on a phone: two stack into a screen and a half.
  const twoMonths = useMediaQuery("(min-width: 640px)", { defaultValue: true });

  return (
    <AdminDialog
      size="lg"
      trigger={
        <Button variant="outline" className={cn("gap-1.5", className)}>
          <Download className="size-4" aria-hidden />
          Download
        </Button>
      }
      title="Download sailings"
      description="Pick the first and last day to include."
      footer={
        <ActionBar
          primary={<DownloadScheduleTable state={date} type={type} />}
        />
      }
    >
      <div className="space-y-4">
        <Calendar
          initialFocus
          mode="range"
          defaultMonth={selected.from}
          selected={selected}
          className="rounded-md border p-2"
          onSelect={(selectedDate) =>
            setDate((prev) => nextRange(prev, selectedDate))
          }
          numberOfMonths={twoMonths ? 2 : 1}
        />
        <p className="text-sm">
          <span className="text-muted-foreground">Selected: </span>
          <span className="font-medium tabular-nums">
            {formatDayKey(date.from, "dateLong")} to{" "}
            {formatDayKey(date.to, "dateLong")}
          </span>
        </p>
      </div>
    </AdminDialog>
  );
}
