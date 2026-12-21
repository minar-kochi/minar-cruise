import { Skeleton } from "@/components/ui/skeleton";
import React from "react";

/** The day's timetable while a date loads: rows in the shape of `SailingRow`. */
export default function ScheduleSelectorLoader({ rows = 3 }: { rows?: number }) {
  return (
    <ul className="divide-y border-t" aria-busy="true" aria-label="Loading sailings">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex min-h-12 items-center gap-4 px-4">
          <div className="min-w-0 flex-1 space-y-1.5 sm:flex sm:items-center sm:gap-4 sm:space-y-0">
            <Skeleton className="h-3.5 w-36 sm:w-44" />
            <Skeleton
              className={["h-3.5 w-1/2", "h-3.5 w-1/3", "h-3.5 w-2/5"][i % 3]}
            />
          </div>
          <Skeleton className="h-6 w-16" />
        </li>
      ))}
    </ul>
  );
}
