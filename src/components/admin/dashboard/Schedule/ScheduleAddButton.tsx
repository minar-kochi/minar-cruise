import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import { trpc } from "@/app/_trpc/client";
import { ConfirmDialog } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { setSyncDatabaseUpdatesScheduleCreation } from "@/lib/features/schedule/ScheduleSlice";
import {
  DefaultMergedSchedule,
  scheduleTimeDraft,
} from "@/lib/features/schedule/selector";
import { formatDayKey, parseIstDayKey } from "@/lib/datetime";
import { Plus } from "lucide-react";
import React, { useState } from "react";
import toast from "react-hot-toast";
import { SelectPackageById } from "@/lib/features/Package/selector";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { ShouldPackageBeAvailableForPublicToSchedule } from "@/lib/validators/Package";
import { SailingSummary, formatDraftTime } from "./SailingSummary";

/**
 * Creates the departure the composer is describing.
 *
 * Reads the draft under the `null` schedule id, because the row being composed
 * is the one that has no id yet — see `TSailingProps`.
 *
 * `onInvalid` is called instead of opening the confirm when the draft is
 * missing a package or a time, so the composer can mark the empty fields.
 */
export default function ScheduleAddButton({
  onInvalid,
  onAdded,
}: {
  onInvalid?: (missing: { package: boolean; times: boolean }) => void;
  /**
   * After the departure is saved and the store synced (the phone sheet closes
   * on it). Runs from the mutation's own onSuccess, so it fires even though
   * closing the sheet unmounts this button.
   */
  onAdded?: () => void;
}) {
  const { invalidate } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;
  const date = useAppSelector((state) => state.schedule.date);
  const [isOpen, setIsOpen] = useState(false);
  const draft = useAppSelector((state) => DefaultMergedSchedule(state, null));
  const PackageDetails = useAppSelector((state) =>
    SelectPackageById(state, draft.packageId),
  );
  const timer = useAppSelector((state) => scheduleTimeDraft(state, null));
  const { invalidate: InvalidateBookingScheduleInfinity } =
    trpc.useUtils().admin.booking.bookingScheduleInfinity;
  const { invalidate: InvalidateScheduleInfinity } =
    trpc.useUtils().admin.schedule.getSchedulesInfinity;
  const dispatch = useAppDispatch();

  const { mutate: createNewSchedule, isPending: isLoading } =
    trpc.admin.schedule.createNewSchedule.useMutation({
      async onMutate(variables) {
        toast.loading(
          `Adding the departure on ${formatDayKey(parseIstDayKey(variables.ScheduleDate), "dayOrdinalMonth")}`,
          { duration: 3000 },
        );
        setIsOpen(false);
      },
      async onSuccess(data) {
        toast.dismiss();
        if (data) {
          toast.success("Departure added.");
          await InvalidateScheduleInfinity(undefined, {
            type: "all",
          });
          await InvalidateBookingScheduleInfinity(undefined, {
            type: "all",
          });
          const keyed = convertScheduleDataDateToDateString(data);
          await invalidate({ ScheduleDate: keyed.day });
          dispatch(setSyncDatabaseUpdatesScheduleCreation(keyed));
          onAdded?.();
        }
      },
      onError(error, variables, context) {
        toast.dismiss();
        // @TODO understand the mutation code and display the error message accordingly.
        if (error.message) {
          toast.error(error.message);
        }
      },
    });

  function handleCreateSchedule() {
    try {
      if (!draft.packageId) {
        return toast.error("Choose a package first.");
      }

      // There is deliberately no "this package is already scheduled today"
      // guard here. That check existed because `@@unique([day, schedulePackage])`
      // made a second sailing in a slot impossible, and refusing it up front gave
      // a better message than the constraint violation would. A second departure
      // of the same package is now the point; what is still illegal is two
      // sailings whose windows intersect, and only the server can see that —
      // `findOverlappingSchedule` reports it.

      // `== null` not falsiness: 0 is midnight, a legal departure.
      //
      // Required for every category now, not just CUSTOM/EXCLUSIVE. A departure
      // is identified by its window, so a schedule without one cannot be told
      // apart from another of the same package on the same date.
      if (timer.startMinutes == null || timer.endMinutes == null) {
        return toast.error(
          `Set a departure and a return time before adding this departure.`,
        );
      }

      const needsExplicitTime =
        PackageDetails?.packageCategory &&
        !ShouldPackageBeAvailableForPublicToSchedule(PackageDetails);

      // See ScheduleUpdateButton: only a real draft, or a category that
      // requires explicit times, counts as an override — a value merely
      // prefilled from the package is the package's own time, and resending it
      // would pin the schedule to a time it should keep inheriting.
      //
      // A second departure of the same package on one date is always a draft, so
      // it always carries its window; nothing rides on the fallback there.
      const sendOverride = needsExplicitTime || timer.source === "draft";

      createNewSchedule({
        packageId: draft.packageId,
        ScheduleDate: date,
        overrideStartMinutes: sendOverride ? timer.startMinutes : null,
        overrideEndMinutes: sendOverride ? timer.endMinutes : null,
      });
    } catch (error) {
      console.log(error);
      return toast.error(`Something went wrong. Please try again.`);
    }
  }

  function openConfirm() {
    const missing = {
      // PackageDetails too: the confirm used to be disabled when the chosen id
      // did not resolve to a package.
      package: !draft.packageId || !PackageDetails,
      times: timer.startMinutes == null || timer.endMinutes == null,
    };
    if (missing.package || missing.times) {
      onInvalid?.(missing);
      return;
    }
    setIsOpen(true);
  }

  return (
    <>
      <Button
        type="button"
        // 44px in the phone sheet's footer: the one action, under the thumb.
        className="h-11 gap-1.5 disabled:opacity-50 sm:h-10"
        onClick={openConfirm}
        disabled={isLoading}
      >
        <Plus className="size-4" aria-hidden />
        Add departure
      </Button>
      <ConfirmDialog
        open={isOpen}
        onOpenChange={setIsOpen}
        tone="default"
        title={`Add ${PackageDetails?.title ?? "this departure"} on ${formatDayKey(date, "dateLongWeekday")}?`}
        confirmLabel="Add departure"
        onConfirm={handleCreateSchedule}
      >
        <SailingSummary
          rows={[
            { label: "Date", value: formatDayKey(date, "dateLongWeekday") },
            {
              label: "Package",
              value: PackageDetails ? PackageDetails.title : "None chosen",
            },
            { label: "Departs", value: formatDraftTime(timer.startMinutes) },
            {
              label: "Returns",
              value: formatDraftTime(timer.endMinutes, timer.startMinutes),
            },
          ]}
        />
      </ConfirmDialog>
    </>
  );
}
