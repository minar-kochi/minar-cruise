import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { AdminPage } from "@/components/admin/ui";
import { buttonVariants } from "@/components/ui/button";
import ScheduleTable from "@/components/admin/dashboard/Schedule/scheduleTable/schedule-table";
import ScheduleDownloadButton from "@/components/admin/dashboard/Schedule/scheduleTable/ScheduleDownloadButton";
import { QuickAddDeparture } from "@/components/admin/dashboard/Schedule/QuickAddDeparture";
import { ScheduleDayProvider } from "@/components/admin/dashboard/Schedule/useScheduleDay";

export default function page() {
  // One day loader for the header's Add departure and each day's Add below.
  // Separate loaders kept separate "newest request" counters, so tapping both
  // within one fetch let the slower answer land under the other day's date.
  return (
    <ScheduleDayProvider>
    <AdminPage
      title="All sailings"
      description="Every upcoming departure and closure, day by day. Times are IST."
      width="full"
      // Room under the last day for the floating Add departure button.
      className="max-lg:pb-24"
      actions={
        <>
          <ScheduleDownloadButton type="scheduleWithoutBookingCount" />
          <Link
            href="/admin/schedule"
            className={buttonVariants({ variant: "outline", className: "gap-1.5" })}
          >
            <CalendarDays className="size-4" aria-hidden />
            Schedule by day
          </Link>
          {/* The one primary: the header button from lg, a floating button
              below it. Both open the quick schedule sheet on today, without
              leaving this list. */}
          <QuickAddDeparture />
        </>
      }
    >
      <ScheduleTable />
    </AdminPage>
    </ScheduleDayProvider>
  );
}
