import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import { trpc } from "@/app/_trpc/client";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogClose,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { setSyncDatabaseUpdatesScheduleCreation } from "@/lib/features/schedule/ScheduleSlice";
import { cn } from "@/lib/utils";
import { formatIstMinutes, returnsNextIstDay } from "@/lib/datetime";
import {
  DefaultMergedSchedule,
  scheduleTimeDraft,
} from "@/lib/features/schedule/selector";
import { formatDayKey, parseIstDayKey } from "@/lib/datetime";
import { Check } from "lucide-react";
import React, { useState } from "react";
import toast from "react-hot-toast";
import { SelectPackageById } from "@/lib/features/Package/selector";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { ShouldPackageBeAvailableForPublicToSchedule } from "@/lib/validators/Package";

/**
 * Creates the departure the composer is describing.
 *
 * Reads the draft under the `null` schedule id, because the row being composed
 * is the one that has no id yet — see `TSailingProps`.
 */
export default function ScheduleAddButton() {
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
          `Confirming Schedule at ${formatDayKey(parseIstDayKey(variables.ScheduleDate), "dayOrdinalMonth")}`,
          { duration: 3000 },
        );
        setIsOpen(false);
      },
      async onSuccess(data) {
        toast.dismiss();
        if (data) {
          toast.success("Schedule set successfully ");
          await InvalidateScheduleInfinity(undefined, {
            type: "all",
          });
          await InvalidateBookingScheduleInfinity(undefined, {
            type: "all",
          });
          const keyed = convertScheduleDataDateToDateString(data);
          await invalidate({ ScheduleDate: keyed.day });
          dispatch(setSyncDatabaseUpdatesScheduleCreation(keyed));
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
  async function handleCreateSchedule(
    e: React.MouseEvent<HTMLButtonElement, MouseEvent>,
  ) {
    e.preventDefault();
    try {
      if (!draft.packageId) {
        return toast.error("Package has not selected. Please select a package");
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
          `Please set a departure and a return time before creating this schedule.`,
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
      return toast.error(`Something went wrong!. Please try again.`);
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(value) => {
        setIsOpen(value);
      }}
    >
      <DialogTrigger
        className={buttonVariants({
          variant: "confirm",
          className: "w-full  gap-1",
        })}
      >
        <Check className="h-4 w-4" />
        <p>Create departure</p>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a Schedule</DialogTitle>
          <DialogDescription className="">
            Please verify the following details before creating a departure for{" "}
            <span className="inline-block bg-muted text-primary  rounded-full font-medium px-2">
              {formatDayKey(date, "date")}
            </span>
            {timer.startMinutes != null ? (
              <>
                {" "}
                from
                <span className="inline-block bg-muted text-primary  rounded-full font-medium px-2 mx-0.5">
                  {" "}
                  {formatIstMinutes(timer.startMinutes)}
                </span>{" "}
                to
                <span className="inline-block bg-muted text-primary  rounded-full font-medium px-2 mx-0.5">
                  {" "}
                  {timer.endMinutes != null
                    ? `${formatIstMinutes(timer.endMinutes)}${
                        returnsNextIstDay(timer.startMinutes, timer.endMinutes)
                          ? " next day"
                          : ""
                      }`
                    : "—"}
                </span>
              </>
            ) : null}{" "}
            under the
            <span
              className={cn(
                "px-2 py-0.5 my-0.5 mx-1 bg-muted text-primary  rounded-full font-medium inline-block ",
                {
                  "bg-destructive": !PackageDetails,
                },
              )}
            >
              {PackageDetails ? PackageDetails.title : "No Package Selected"}
            </span>
            plan.
          </DialogDescription>
        </DialogHeader>
        <div>
          <div className="flex gap-1">
            <DialogClose asChild>
              <Button className="" variant={"ghost"}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              onClick={handleCreateSchedule}
              disabled={!PackageDetails}
              variant={"secondary"}
              className={cn("text-green-400", {
                "text-red-500": !PackageDetails,
              })}
            >
              Confirm schedule
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
