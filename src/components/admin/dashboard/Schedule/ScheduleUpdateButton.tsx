import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import React, { useState } from "react";
import { formatDayKey } from "@/lib/datetime";
import { ConfirmDialog } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { SelectPackageById } from "@/lib/features/Package/selector";
import { ShouldPackageBeAvailableForPublicToSchedule } from "@/lib/validators/Package";
import { trpc } from "@/app/_trpc/client";
import toast from "react-hot-toast";
import { setSyncDatabaseUpdatesScheduleCreation } from "@/lib/features/schedule/ScheduleSlice";
import {
  DefaultMergedSchedule,
  isScheduleInputsChanged,
  scheduleTimeDraft,
} from "@/lib/features/schedule/selector";
import type { TSailingProps } from "./ScheduleSelector";
import { SailingSummary, formatDraftTime } from "./SailingSummary";

export default function ScheduleUpdateButton({
  scheduleId,
  label,
}: TSailingProps & { label: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const date = useAppSelector((state) => state.schedule.date);

  const merged = useAppSelector((state) =>
    DefaultMergedSchedule(state, scheduleId),
  );

  const isScheduleChanged = useAppSelector((state) =>
    isScheduleInputsChanged(state, scheduleId),
  );
  const timer = useAppSelector((state) => scheduleTimeDraft(state, scheduleId));
  const PackageDetails = useAppSelector((state) =>
    SelectPackageById(state, merged.packageId),
  );
  const { invalidate } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;

  const { invalidate: InvalidateScheduleInfinity } =
    trpc.useUtils().admin.schedule.getSchedulesInfinity;
  const dispatch = useAppDispatch();

  const { mutate: updateSchedule, isPending } =
    trpc.admin.schedule.updateSchedule.useMutation({
      async onMutate(variables) {
        // The date comes from the store rather than the input: an update names
        // the schedule by id now, and the row's date is not something an update
        // can move.
        toast.loading(
          `Saving the departure on ${formatDayKey(date, "dayOrdinalMonth")}`,
          { duration: 3000 },
        );
        setIsOpen(false);
      },
      async onSuccess(data, variables, context) {
        toast.dismiss();
        await InvalidateScheduleInfinity(undefined, {
          type: "all",
        });
        const keyed = convertScheduleDataDateToDateString(data);
        await invalidate({ ScheduleDate: keyed.day });
        dispatch(setSyncDatabaseUpdatesScheduleCreation(keyed));
      },
      onError(error, variables, context) {
        toast.dismiss();
        // @TODO understand the mutation code and display the error message accordingly.
        if (error.message) {
          toast.error(error.message);
        }
      },
    });

  async function handleScheduleUpdate() {
    if (!scheduleId) {
      toast.error("There is nothing to save on this departure.");
      return;
    }
    if (!merged.packageId) {
      toast.error("Choose a package to save.");
      return;
    }

    // Send an override ONLY when there is genuinely one to send.
    //
    // The time inputs render for every package type, so `timer` is populated
    // even when the admin never touched them — it falls back to the saved
    // schedule, then to the package's own departure. Passing that back as an
    // override would mark every ordinary update `isTimeOverridden`, and would
    // pin the schedule to a time it should keep inheriting.
    //
    // A draft means the admin typed something. EXCLUSIVE/CUSTOM packages always
    // need explicit times, so those resend the saved value rather than null.
    const needsExplicitTime =
      !!PackageDetails?.packageCategory &&
      !ShouldPackageBeAvailableForPublicToSchedule(PackageDetails);
    const sendOverride = needsExplicitTime || timer.source === "draft";

    updateSchedule({
      scheduleId,
      packageId: merged.packageId,
      overrideStartMinutes: sendOverride ? timer.startMinutes : null,
      overrideEndMinutes: sendOverride ? timer.endMinutes : null,
    });
  }

  const packageChanged = Boolean(isScheduleChanged.packageId);
  const timeChanged = Boolean(isScheduleChanged.isTimeChanged);

  return (
    <>
      <Button
        type="button"
        className="disabled:opacity-50"
        onClick={() => setIsOpen(true)}
        disabled={!isScheduleChanged.isAnyChanged || isPending}
      >
        Save changes
      </Button>
      <ConfirmDialog
        open={isOpen}
        onOpenChange={setIsOpen}
        tone={packageChanged ? "destructive" : "default"}
        title={`Save changes to ${label} on ${formatDayKey(date, "dateLong")}?`}
        description={
          packageChanged
            ? "Existing bookings on this departure move to the new package. Move or cancel them first if they should not."
            : "Only the times change. Bookings stay on this departure and keep their package."
        }
        confirmLabel={packageChanged ? "Change package" : "Save times"}
        onConfirm={handleScheduleUpdate}
      >
        <SailingSummary
          rows={[
            ...(packageChanged
              ? [
                  {
                    label: "New package",
                    value: PackageDetails?.title ?? "None chosen",
                  },
                ]
              : []),
            ...(timeChanged
              ? [
                  {
                    label: "Departs",
                    value: formatDraftTime(timer.startMinutes),
                  },
                  {
                    label: "Returns",
                    value: formatDraftTime(
                      timer.endMinutes,
                      timer.startMinutes,
                    ),
                  },
                ]
              : []),
          ]}
        />
      </ConfirmDialog>
    </>
  );
}
