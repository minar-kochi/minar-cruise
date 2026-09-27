import { useAppSelector } from "@/hooks/adminStore/reducer";
import { calendarDateToDayKey } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { DayContentProps } from "react-day-picker";

/** More dots than this under one cell is mush, not information. */
const MAX_DOTS = 4;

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

  return (
    <span className="">
      <div className="absolute w-full -bottom-[3px] left-0 items-center  justify-center flex gap-1">
        {onThisDay.slice(0, MAX_DOTS).map((sailing) => (
          <div
            key={`schedule-dot-${sailing.scheduleId}`}
            className={cn(
              "w-1 h-1 rounded-full",
              sailing.status === "BLOCKED" ? "bg-red-600" : "bg-cyan-600",
            )}
          />
        ))}
      </div>
      {props.date.getDate()}
    </span>
  );
}
