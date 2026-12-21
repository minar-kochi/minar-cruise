"use client";

import * as React from "react";
import { formatDayKey, type IstDayKey } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Calendar, CalendarProps } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { CalendarDays } from "lucide-react";
import { DOT_CLASS } from "./CustomScheduleDateContent";

/**
 * A date button that opens a month calendar. Picking a day closes it: the
 * operator picked, so the popover has done its job.
 */
export function PopOverDatePicker({
  calenderProps,
  date,
  className,
}: {
  calenderProps: CalendarProps;
  date?: IstDayKey;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          aria-label={
            date
              ? `Change date, ${formatDayKey(date, "dateFull")} selected`
              : "Pick a date"
          }
          className={cn(
            "w-full justify-start gap-2 text-left font-normal tabular-nums",
            !date && "text-muted-foreground",
            className,
          )}
        >
          <CalendarDays className="size-4 shrink-0" aria-hidden />
          {date ? formatDayKey(date, "dateLongWeekday") : <span>Pick a date</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          {...calenderProps}
          onDayClick={(...args) => {
            calenderProps.onDayClick?.(...args);
            setOpen(false);
          }}
        />
        <div className="flex items-center justify-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className={DOT_CLASS.sailing} aria-hidden />
            Departure
          </span>
          <span className="flex items-center gap-1.5">
            <span className={DOT_CLASS.closure} aria-hidden />
            Closed
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
