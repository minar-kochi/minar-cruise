"use client";

import { useSelectedSailing } from "@/hooks/useSelectedSailing";
import { formatDayKey, type IstDayKey } from "@/lib/datetime";
import { resolveSailingTimeDisplay } from "@/lib/helpers/sailingTimeDisplay";
import { cn } from "@/lib/utils";
import { Clock } from "lucide-react";

/**
 * The "Time" card, split out of the server-rendered header so it can follow the
 * date the customer picks.
 *
 * The header used to print the package's own `startMinutesIst + duration` and
 * nothing else, so a sailing an admin had moved for one date still advertised
 * the package default — a customer arriving for a 9:00 departure that had been
 * shifted to 10:00.
 *
 * First paint is still the package default: the query has no data on the server
 * and is pending on the client's first render, so the two agree and there is no
 * hydration mismatch. It swaps once a date is known.
 *
 * Deliberately the same two lines as the Adult and Child cards beside it — a
 * small label over a bold value. This card sits in an `items-center` row with
 * them, so a third line makes it taller than its siblings and the whole row
 * reads as misaligned. When the time turns out to differ from the usual one,
 * the value changes COLOUR rather than gaining a caption: colour costs no
 * layout, and the booking card below has the room to say it in words.
 */
export default function PackageHeaderTime({
  packageId,
  startMinutesIst,
  duration,
  initialDate,
  initialScheduleId,
}: {
  packageId: string;
  startMinutesIst: number;
  duration: number;
  initialDate?: IstDayKey;
  initialScheduleId?: string;
}) {
  const { date, schedule } = useSelectedSailing({
    packageId,
    fallbackDate: initialDate,
    fallbackScheduleId: initialScheduleId,
  });

  const { label, isRevised, usualLabel } = resolveSailingTimeDisplay({
    packageStartMinutesIst: startMinutesIst,
    packageDurationMinutes: duration,
    schedule,
  });

  return (
    <div className="flex items-center gap-3 px-4 py-2 bg-white/70 rounded-lg shadow-md">
      <Clock
        className={cn("w-5 h-5 text-gray-700", {
          "text-amber-700": isRevised,
        })}
      />
      <div className="text-gray-800">
        <span className="text-xs block">Time</span>
        <span
          className={cn("font-bold block whitespace-nowrap", {
            "text-amber-700": isRevised,
          })}
          /* Carries the "why" for anyone who hovers, at no cost to the layout. */
          title={
            isRevised && date
              ? `Special timing on ${formatDayKey(date, "dateLongWeekday")} — this cruise usually sails ${usualLabel}`
              : undefined
          }
        >
          {label}
        </span>
      </div>
    </div>
  );
}
