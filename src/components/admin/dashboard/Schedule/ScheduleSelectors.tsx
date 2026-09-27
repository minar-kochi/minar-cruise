"use client";
import React from "react";
import ScheduleSelector from "./ScheduleSelector";
import ScheduleBlockButton from "./ScheduleBlockButton";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { formatDayKey } from "@/lib/datetime";

const CARD =
  "rounded-md basis-full group-[.schedule-sheet]:border-b group-[.schedule-page]:border-2 group-[.schedule-page]:max-w-[365px] p-4 w-full py-2";

/**
 * The selected date's timetable.
 *
 * Five fixed panels — breakfast, lunch, sunset, dinner, custom — rendered
 * whether or not the date had anything in them, because
 * `@@unique([day, schedulePackage])` made five the most a date could hold. The
 * cap is gone, so the day's own list drives this: one card per saved departure
 * in `startsAt` order, plus one composer at the end for adding another. An
 * evening cruise at 15:30 and a second at 17:30 are simply two cards.
 */
export default function ScheduleSelectors() {
  const date = useAppSelector((state) => state.schedule.date);
  const sailings = useAppSelector(
    (state) => state.schedule.currentDateSchedule,
  );

  return (
    <div>
      <div className="flex items-center justify-between gap-2 flex-wrap my-3">
        <p className="font-medium text-sm">
          {sailings.length === 0
            ? `Nothing scheduled on ${formatDayKey(date, "date")}`
            : `${sailings.length} ${sailings.length === 1 ? "departure" : "departures"} on ${formatDayKey(date, "date")}`}
        </p>
        <div className="w-full max-w-[220px]">
          <ScheduleBlockButton wholeDay />
        </div>
      </div>
      <div className="group-[.schedule-page]:grid gap-4 items-start grid-cols-1 md:grid-cols-2  xl:grid-cols-3 2xl:grid-cols-4">
        {sailings.map((sailing) => (
          <div className={CARD} key={`ScheduleSelector-${sailing.id}`}>
            <ScheduleSelector scheduleId={sailing.id} />
          </div>
        ))}
        {/* The composer is always last, so "add another departure" sits where the
            day ends rather than being a mode the admin has to enter. */}
        <div
          className={`${CARD} group-[.schedule-page]:border-dashed`}
          key="ScheduleSelector-new-departure"
        >
          <ScheduleSelector scheduleId={null} />
        </div>
      </div>
    </div>
  );
}
