"use client";
import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import { trpc } from "@/app/_trpc/client";
import { LockOpen } from "lucide-react";
import React from "react";
import { formatDayKey } from "@/lib/datetime";
import { ConfirmDialog, DangerButton } from "@/components/admin/ui";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import toast from "react-hot-toast";
import { setSyncDatabaseDeleteSchedule } from "@/lib/features/schedule/ScheduleSlice";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

/** Lifts a closure: the window becomes bookable again. */
export default function ScheduleUnblockButton({
  scheduleId,
  label,
  className,
}: {
  scheduleId: string;
  label: string;
  className?: string;
}) {
  const date = useAppSelector((state) => state.schedule.date);
  const { invalidate: InvalidateScheduleInfinity } =
    trpc.useUtils().admin.schedule.getSchedulesInfinity;
  const { invalidate } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;
  const dispatch = useAppDispatch();
  const router = useRouter();

  const { mutateAsync } = trpc.admin.schedule.unBlockScheduleById.useMutation({
    async onSuccess(data, variables, context) {
      // setSyncDatabaseDeleteSchedule
      try {
        await InvalidateScheduleInfinity(undefined, {
          type: "all",
        });
        const keyed = convertScheduleDataDateToDateString(data);
        await invalidate({ ScheduleDate: keyed.day });
        dispatch(setSyncDatabaseDeleteSchedule(keyed));
        router.refresh();
        toast.success("Closure removed.");
      } catch (error) {
        toast.error("The closure was removed, but this screen did not update. Reload the page.");
      }
    },
    onError(error, variables, context) {
      toast.error(error.message);
    },
  });

  const handleUnblock = () =>
    mutateAsync({
      scheduleId,
    });

  return (
    <ConfirmDialog
      trigger={
        <DangerButton type="button" size="sm" className={cn("gap-1.5", className)}>
          <LockOpen className="size-4" aria-hidden />
          Reopen
        </DangerButton>
      }
      title={`Reopen ${label.replace(/^Closed /, "")} on ${formatDayKey(date, "dateLong")}?`}
      description="The closure is removed. This window can be booked and scheduled again."
      confirmLabel="Reopen window"
      pendingLabel="Reopening"
      onConfirm={handleUnblock}
    />
  );
}
