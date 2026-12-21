import AllSchedules from "@/components/admin/booking/AllSchedules";
import ScheduleDownloadButton from "@/components/admin/dashboard/Schedule/scheduleTable/ScheduleDownloadButton";
import { AdminPage } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { History } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Bookings" };

export default function page() {
  return (
    <AdminPage
      title="Bookings by sailing"
      description="Open a sailing to see, add or move its bookings."
      width="full"
      actions={
        <>
          <Button asChild variant="outline">
            <Link href="/admin/booking/recent">
              <History className="mr-2 size-4" aria-hidden />
              Recent bookings
            </Link>
          </Button>
          <ScheduleDownloadButton type="scheduleWithBookingCount" />
        </>
      }
    >
      <AllSchedules />
    </AdminPage>
  );
}
