"use client";
import { AdminDialog } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { CalendarOff } from "lucide-react";
import BlockMultipleSchedulesCalender from "./scheduleTable/block-multiple-schedules-calender";

/**
 * Close (or reopen) a run of whole days at once: monsoon, dry dock, holidays.
 * A dialog from md, a bottom sheet on phones (AdminDialog). The calendar owns
 * its range and its two confirms, so its ActionBar stays in the body.
 */
export default function BlockMultipleSchedulesButton() {
  return (
    <AdminDialog
      size="lg"
      trigger={
        <Button variant="outline" className="gap-1.5">
          <CalendarOff className="size-4" aria-hidden />
          Close several days
        </Button>
      }
      title="Close or reopen a range of days"
      description="Pick the first and last day. Days with a departure are greyed out: delete the departure first to close them."
    >
      <BlockMultipleSchedulesCalender />
    </AdminDialog>
  );
}
