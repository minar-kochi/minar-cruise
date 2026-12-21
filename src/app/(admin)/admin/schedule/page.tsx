import Link from "next/link";
import { List } from "lucide-react";
import ScheduleBar from "@/container/admin/schedule/ScheduleContainer";
import BlockMultipleSchedulesButton from "@/components/admin/dashboard/Schedule/block-multiple-schedules-button";
import { AdminPage } from "@/components/admin/ui";
import { buttonVariants } from "@/components/ui/button";

export default async function ScheduleAdminPage() {
  return (
    <AdminPage
      title="Schedule"
      description="Pick a day to add, change or close its sailings. Times are IST."
      width="full"
      // Room under the last sailing for the floating Add departure button.
      className="max-lg:pb-24"
      actions={
        <>
          <Link
            href="/admin/schedule/view"
            className={buttonVariants({ variant: "outline", className: "gap-1.5" })}
          >
            <List className="size-4" aria-hidden />
            All sailings
          </Link>
          <BlockMultipleSchedulesButton />
        </>
      }
    >
      <ScheduleBar variant="page" />
    </AdminPage>
  );
}
