"use client";
import { calendarDateToDayKey, dayKeyToCalendarDate } from "@/lib/datetime";
import React from "react";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { cn, getPrevTimeStamp } from "@/lib/utils";
import { PopOverDatePicker } from "./PopOverScheduleDate";
import { CustomDayContentWithScheduleIndicator } from "./CustomScheduleDateContent";
import { useScheduleDay } from "./useScheduleDay";

/**
 * The admin's "which day am I looking at" control. Also used by the booking
 * screens (move/change booking), where it drives the same store date.
 */
export default function ScheduleDatePicker({
  className,
}: {
  className?: string;
}) {
  const date = useAppSelector((state) => state.schedule.date);
  const { load } = useScheduleDay();

  return (
    <PopOverDatePicker
      date={date}
      calenderProps={{
        components: {
          DayContent: CustomDayContentWithScheduleIndicator,
        },
        sizeMode: "lg_admin",
        mode: "single",
        // The cell the operator clicked, not `new Date(key)` (UTC midnight,
        // which highlights the previous day west of UTC).
        selected: dayKeyToCalendarDate(date),
        onSelect: async (selectedDate) => {
          if (!selectedDate) return;
          await load(calendarDateToDayKey(selectedDate));
        },
        disabled: (day) => {
          const currDate = getPrevTimeStamp(Date.now());
          return day < new Date(currDate);
        },
        className: cn("", className),
      }}
    />
  );
}
