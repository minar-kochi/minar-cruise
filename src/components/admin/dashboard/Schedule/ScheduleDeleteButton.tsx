"use client";
import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import { trpc } from "@/app/_trpc/client";
import { Trash2 } from "lucide-react";
import React from "react";
import { formatDayKey } from "@/lib/datetime";
import { ConfirmDialog, DangerButton } from "@/components/admin/ui";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import toast from "react-hot-toast";
import { useRouter } from "next/navigation";
import { setSyncDatabaseUpdatesScheduleDeletion } from "@/lib/features/schedule/ScheduleSlice";
import type { TSailingProps } from "./ScheduleSelector";

export default function ScheduleDeleteButton({
  scheduleId,
  label,
}: TSailingProps & { label: string }) {
  const date = useAppSelector((state) => state.schedule.date);

  const { invalidate: InvalidateScheduleInfinity } =
    trpc.useUtils().admin.schedule.getSchedulesInfinity;

  const { invalidate } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;

  const dispatch = useAppDispatch();

  const router = useRouter();
  const { mutateAsync } = trpc.admin.schedule.deleteScheduleById.useMutation({
    async onSuccess(data, variables, context) {
      await InvalidateScheduleInfinity(undefined, {
        type: "all",
      });
      const keyed = convertScheduleDataDateToDateString(data);
      await invalidate({ ScheduleDate: keyed.day });
      dispatch(setSyncDatabaseUpdatesScheduleDeletion(keyed));
      router.refresh();
      toast.success("Departure deleted.");
    },
    onError(error, variables, context) {
      toast.error(error.message);
    },
  });

  const handleDeleteButton = () => {
    // The id is the whole identity of the row now, so the two-step "is there a
    // schedule in this slot, and does it have an id?" probe collapses to one.
    if (!scheduleId) {
      toast.error("This departure no longer exists.");
      return;
    }
    // A promise keeps the dialog open with a spinner until the server answers,
    // and open on failure so the operator can retry.
    return mutateAsync({
      scheduleId,
    });
  };

  return (
    <ConfirmDialog
      trigger={
        <DangerButton type="button" className="gap-1.5">
          <Trash2 className="size-4" aria-hidden />
          Delete departure
        </DangerButton>
      }
      title={`Delete ${label} on ${formatDayKey(date, "dateLong")}?`}
      description="The departure is removed from this day and from the calendar. This cannot be undone."
      confirmLabel="Delete departure"
      pendingLabel="Deleting"
      onConfirm={handleDeleteButton}
    />
  );
}
