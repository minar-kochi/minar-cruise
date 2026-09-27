"use client";

import { useClientSelector } from "@/hooks/clientStore/clientReducers";
import { useSelectedSailing } from "@/hooks/useSelectedSailing";
import { getPackageById } from "@/lib/features/client/packageClientSelectors";
import { formatDayKey, istToday } from "@/lib/datetime";
import { resolveSailingTimeDisplay } from "@/lib/helpers/sailingTimeDisplay";
import { cn } from "@/lib/utils";

/**
 * "Which sailing am I looking at" — the date the customer has picked and the
 * time that date actually departs and returns.
 *
 * The date alone used to sit here, so a customer choosing a date an admin had
 * moved got no hint that this sailing leaves at a different hour from the one
 * printed further up the page. Date and time belong in one block because they
 * are one fact.
 *
 * This is where the difference is spelled out rather than in the page header:
 * the header's Time card shares a row with the price cards and cannot grow
 * without unbalancing it, while this card stands alone.
 */
export default function SelectedSailingCard({
  packageId,
  className,
}: {
  packageId: string;
  className?: string;
}) {
  const { date, schedule } = useSelectedSailing({ packageId });
  const packageData = useClientSelector((state) =>
    getPackageById(state, packageId),
  );

  const { label, isRevised, usualLabel } = resolveSailingTimeDisplay({
    packageStartMinutesIst: packageData?.startMinutesIst,
    packageDurationMinutes: packageData?.duration,
    schedule,
  });

  return (
    <div
      className={cn(
        "rounded-md py-2 px-6 mt-4 mb-2 text-center border transition-colors",
        isRevised
          ? "bg-amber-50 border-amber-300"
          : "bg-secondary border-transparent",
        className,
      )}
    >
      <div className="font-semibold text-xl text-black">
        {formatDayKey(date ?? istToday(), "dateWeekday")}
      </div>
      {/*
       * Always rendered, even before the month's schedules land — it falls back
       * to the package's usual time, so the block never changes height and
       * nothing below it jumps when the query resolves.
       */}
      <div
        className={cn(
          "text-sm font-medium whitespace-nowrap",
          isRevised ? "text-amber-900" : "text-gray-600",
        )}
      >
        {label}
      </div>
      {/*
       * Reserved height, not a conditional line. Only the overridden case has
       * anything to say, but a caption that appears out of nowhere pushes the
       * countdown and the calendar down the moment the query resolves.
       */}
      <div className="min-h-4 text-xs text-amber-800">
        {isRevised && `Special timing — usually ${usualLabel}`}
      </div>
    </div>
  );
}
