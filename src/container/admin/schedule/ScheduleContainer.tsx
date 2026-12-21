import React from "react";
import ScheduleDayNav from "@/components/admin/dashboard/Schedule/ScheduleDayNav";
import ScheduleSelectors from "@/components/admin/dashboard/Schedule/ScheduleSelectors";
import DepartureComposer from "@/components/admin/dashboard/Schedule/DepartureComposer";
import { ScheduleDayProvider } from "@/components/admin/dashboard/Schedule/useScheduleDay";

/**
 * The day editor: date controls, the day's timetable, and the composer.
 *
 * `page` (the Schedule screen) sets the composer beside the timetable on wide
 * screens so both stay in view. Below lg the composer is a floating "Add
 * departure" button (AddDepartureFab) that opens it in a bottom sheet, so it
 * takes no room in the page flow at all: the day's list starts right under
 * the date controls.
 *
 * `sheet` (the quick schedule panel, opened from the sidebar or from "Add
 * departure" on All sailings) is one column: date, then the composer, then
 * the day's list. The composer comes before the list because adding is what
 * the quick panel is opened for most, and a busy day's list would otherwise
 * push it below the fold on a phone. The list stays underneath as the
 * "what's already on this day" check before saving.
 */
export default function ScheduleBar({
  variant = "page",
}: {
  variant?: "page" | "sheet";
}) {
  if (variant === "sheet") {
    return (
      <ScheduleDayProvider>
        <div className="space-y-4">
          <ScheduleDayNav />
          <DepartureComposer variant="sheet" />
          <ScheduleSelectors />
        </div>
      </ScheduleDayProvider>
    );
  }

  return (
    <ScheduleDayProvider>
      <div className="space-y-4">
        <ScheduleDayNav />
        {/* No gap below lg: the composer's grid cell is empty there (its
            trigger is position: fixed), and a gap would pad the list's end. */}
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-4">
          <ScheduleSelectors />
          {/* top-16: under the 48px sticky admin header, not behind it. */}
          <div className="lg:sticky lg:top-16">
            <DepartureComposer variant="page" />
          </div>
        </div>
      </div>
    </ScheduleDayProvider>
  );
}
