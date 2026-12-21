"use client";
import React, { useState } from "react";
import { CalendarPlus } from "lucide-react";
import { AdminSection, EmptyState, ErrorState } from "@/components/admin/ui";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { formatDayKey } from "@/lib/datetime";
import ScheduleBlockButton from "./ScheduleBlockButton";
import SailingRow from "./SailingRow";
import ScheduleSelectorLoader from "./Loader/ScheduleSelectorLoader";
import { useScheduleDay } from "./useScheduleDay";

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The selected date's timetable.
 *
 * Five fixed panels — breakfast, lunch, sunset, dinner, custom — rendered
 * whether or not the date had anything in them, because
 * `@@unique([day, schedulePackage])` made five the most a date could hold. The
 * cap is gone, so the day's own list drives this: one row per saved departure
 * or closure in `startsAt` order. Adding one is the composer beside it.
 *
 * One row is open for editing at a time, which is also all the store can hold:
 * there is a single draft, and touching another row starts a fresh one.
 */
export default function ScheduleSelectors() {
  const date = useAppSelector((state) => state.schedule.date);
  const sailings = useAppSelector(
    (state) => state.schedule.currentDateSchedule,
  );
  const { pending, error, load } = useScheduleDay();
  const [expanded, setExpanded] = useState<{
    date: string;
    id: string;
  } | null>(null);

  // Rows from another day are on screen while (or because) this day did not
  // load; never show them under this date.
  const stale = sailings.length > 0 && sailings[0].day !== date;
  // Stale with nothing in flight here means another loader (the dashboard's
  // "Next 7 days", a booking page's date picker) set this date and its fetch
  // failed — the error lives in THAT loader's state, not ours. Waiting on a
  // skeleton would wait forever, so treat it as a failure this screen can retry.
  const failedElsewhere = stale && !pending && !error;
  const closures = sailings.filter((s) => s.scheduleStatus === "BLOCKED").length;
  const departures = sailings.length - closures;

  let summary: string;
  if (error || failedElsewhere) summary = "Couldn't load this day.";
  else if (pending || stale) summary = "Loading sailings";
  else if (sailings.length === 0) summary = "Nothing scheduled.";
  else
    summary = [
      departures > 0 ? plural(departures, "departure", "departures") : null,
      closures > 0 ? plural(closures, "closure", "closures") : null,
    ]
      .filter(Boolean)
      .join(", ");

  let body: React.ReactNode;
  if (error || failedElsewhere) {
    body = (
      <div className="border-t">
        <ErrorState
          title="Couldn't load this day's sailings"
          description={error ?? "Try loading the day again."}
          onRetry={() => load(date)}
          retrying={pending}
        />
      </div>
    );
  } else if (pending || stale) {
    body = <ScheduleSelectorLoader />;
  } else if (sailings.length === 0) {
    body = (
      <div className="border-t">
        <EmptyState
          icon={CalendarPlus}
          title="No departures on this day"
          description="Add one with Add a departure. If the boat is not running, close the day so nothing can be booked."
        />
      </div>
    );
  } else {
    body = (
      <ul className="divide-y border-t" aria-label={`Sailings on ${formatDayKey(date, "dateLong")}`}>
        {sailings.map((sailing) => (
          <SailingRow
            key={`ScheduleSelector-${sailing.id}`}
            scheduleId={sailing.id}
            expanded={expanded?.date === date && expanded.id === sailing.id}
            onToggle={() =>
              setExpanded((prev) =>
                prev?.date === date && prev.id === sailing.id
                  ? null
                  : { date, id: sailing.id },
              )
            }
          />
        ))}
      </ul>
    );
  }

  return (
    <AdminSection
      title={formatDayKey(date, "dateFull")}
      description={<span aria-live="polite">{summary}</span>}
      actions={<ScheduleBlockButton wholeDay size="sm" />}
      flush
    >
      {body}
    </AdminSection>
  );
}
