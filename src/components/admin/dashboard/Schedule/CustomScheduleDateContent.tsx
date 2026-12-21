import { useAppSelector } from "@/hooks/adminStore/reducer";
import { calendarDateToDayKey } from "@/lib/datetime";
import { DayContentProps } from "react-day-picker";

/** More dots than this under one cell is mush, not information. */
const MAX_DOTS = 4;

/** Shared with the calendar legend so the two can never drift apart. */
export const DOT_CLASS = {
  sailing: "size-1 shrink-0 rounded-full bg-info",
  closure: "size-1 shrink-0 rounded-full bg-danger",
} as const;

/**
 * The dots under a day in the schedule calendar — one per departure.
 *
 * This read five slot-named arrays off the store and drew a fixed colour per
 * slot, so a date could show at most five dots and the colour carried the
 * slot's name. Neither survives 2026-08-decouple-slots: a date holds any number
 * of sailings and there is no slot to colour by, so the dots now count
 * departures and the only distinction drawn is sailing vs closure.
 */
export function CustomDayContentWithScheduleIndicator(props: DayContentProps) {
  const upComingSchedules = useAppSelector(
    (state) => state.schedule.upComingSchedules,
  );

  const { date } = props;

  // Compare day keys, not Date fields. `new Date(item.date)` parsed the stored
  // `YYYY-MM-DD` as UTC midnight and compared it against a calendar cell built
  // in local time, so west of UTC every dot landed on the previous day.
  const dayKey = calendarDateToDayKey(date);
  const onThisDay = upComingSchedules.filter((item) => item.date === dayKey);
  const closures = onThisDay.filter((s) => s.status === "BLOCKED").length;
  const sailings = onThisDay.length - closures;

  return (
    <span>
      <span
        className="absolute -bottom-[3px] left-0 flex w-full items-center justify-center gap-1"
        aria-hidden
      >
        {onThisDay.slice(0, MAX_DOTS).map((sailing) => (
          <span
            key={`schedule-dot-${sailing.scheduleId}`}
            className={
              sailing.status === "BLOCKED" ? DOT_CLASS.closure : DOT_CLASS.sailing
            }
          />
        ))}
      </span>
      {props.date.getDate()}
      {onThisDay.length > 0 ? (
        <span className="sr-only">
          {sailings > 0
            ? `, ${sailings} ${sailings === 1 ? "departure" : "departures"}`
            : ""}
          {closures > 0 ? `, ${closures} closed` : ""}
        </span>
      ) : null}
    </span>
  );
}
