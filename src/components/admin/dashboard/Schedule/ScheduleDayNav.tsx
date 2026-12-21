"use client";

import { Button } from "@/components/ui/button";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { addDaysToKey, compareDayKeys, istToday } from "@/lib/datetime";
import { ChevronLeft, ChevronRight } from "lucide-react";
import ScheduleDatePicker from "./ScheduleDatePicker";
import { useScheduleDay } from "./useScheduleDay";

/**
 * Previous day / date picker / next day / today. Stepping a day is the
 * commonest move on this screen, so it is one click, not calendar-open,
 * pick, close. Past days stay out of reach, as they are in the calendar.
 */
export default function ScheduleDayNav() {
  const date = useAppSelector((state) => state.schedule.date);
  const { load } = useScheduleDay();
  const today = istToday();
  const atToday = compareDayKeys(date, today) <= 0;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-1 sm:flex-none">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="shrink-0 disabled:opacity-50"
          aria-label="Previous day"
          title="Previous day"
          disabled={atToday}
          onClick={() => load(addDaysToKey(date, -1))}
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <div className="min-w-0 flex-1 sm:w-60 sm:flex-none">
          <ScheduleDatePicker />
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="shrink-0"
          aria-label="Next day"
          title="Next day"
          onClick={() => load(addDaysToKey(date, 1))}
        >
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
      <Button
        type="button"
        variant="outline"
        className="disabled:opacity-50"
        disabled={date === today}
        onClick={() => load(today)}
      >
        Today
      </Button>
    </div>
  );
}
