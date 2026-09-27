"use client";
import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import { trpc } from "@/app/_trpc/client";
import { Ban } from "lucide-react";
import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatDayKey, formatIstMinutes } from "@/lib/datetime";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import toast from "react-hot-toast";
import { useRouter } from "next/navigation";
import { setSyncDatabaseUpdatesScheduleCreation } from "@/lib/features/schedule/ScheduleSlice";
import { scheduleTimeDraft } from "@/lib/features/schedule/selector";

/**
 * Closes the boat over a time window.
 *
 * A BLOCKED row used to be a marker in a slot — "no breakfast cruise today" —
 * with no times on it at all, which is why blocking took a `SCHEDULED_TIME`.
 * There are no slots to mark now, so a closure is a real window with no package,
 * and it collides with sailings through the same EXCLUDE constraint they collide
 * with each other through.
 *
 * `wholeDay` is not a different kind of row, only a different window: the whole
 * IST day. That is the only reason this component takes a flag rather than two
 * components existing.
 */
export default function ScheduleBlockButton({
  wholeDay = false,
}: {
  wholeDay?: boolean;
}) {
  const [open, isOpen] = useState(false);
  const date = useAppSelector((state) => state.schedule.date);
  // The composer's draft — the same inputs the admin describes a departure with.
  const timer = useAppSelector((state) => scheduleTimeDraft(state, null));
  const { invalidate: InvalidateScheduleInfinity } =
    trpc.useUtils().admin.schedule.getSchedulesInfinity;
  const { invalidate } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;
  const dispatch = useAppDispatch();

  const windowLabel = wholeDay
    ? "the whole day"
    : timer.startMinutes != null && timer.endMinutes != null
      ? `${formatIstMinutes(timer.startMinutes)} – ${formatIstMinutes(timer.endMinutes)}`
      : "the selected window";

  const router = useRouter();
  const { mutate, isPending } =
    trpc.admin.schedule.blockScheduleByDateAndStatus.useMutation({
      async onSuccess(data, variables, context) {
        await InvalidateScheduleInfinity(undefined, {
          type: "all",
        });
        const keyed = convertScheduleDataDateToDateString(data);
        await invalidate({ ScheduleDate: keyed.day });
        // A closure is a row on the date like any other, so the calendar and the
        // day's list take it the same way a new sailing is taken.
        dispatch(setSyncDatabaseUpdatesScheduleCreation(keyed));

        isOpen(false);
        router.refresh();
        toast.success("Schedule is blocked.");
      },
      onError(error, variables, context) {
        toast.error(error.message);
      },
    });

  const handleBlockButton = () => {
    // A whole-day closure sends no window at all. That is the procedure's own
    // contract — omitting both minutes means IST midnight to next IST midnight —
    // and it is the only way to express it from here: `istMinutesSchema` caps a
    // time of day at 1439, so the 1440 that a full day actually spans cannot be
    // sent as an override. The server, which is not reading a clock input, has
    // no such ceiling.
    if (wholeDay) {
      mutate({
        ScheduleDate: date,
        overrideStartMinutes: null,
        overrideEndMinutes: null,
      });
      return;
    }

    // `== null` not falsiness: 0 is midnight, a legal start for a closure.
    if (timer.startMinutes == null || timer.endMinutes == null) {
      toast.error("Please set the window to close before blocking.");
      return;
    }
    mutate({
      ScheduleDate: date,
      overrideStartMinutes: timer.startMinutes,
      overrideEndMinutes: timer.endMinutes,
    });
  };
  return (
    <Dialog open={open} onOpenChange={isOpen}>
      <DialogTrigger
        className={buttonVariants({
          variant: "outline",
          className:
            "w-full  gap-1 border-destructive border-2 text-destructive",
        })}
      >
        <Ban className="h-4 w-4 text-red-600" />
        <p className="text-red-600">
          {wholeDay ? "Close the whole day" : "Close this window"}
        </p>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Block Schedule</DialogTitle>
          <DialogDescription>
            Are you sure to close {windowLabel} on {formatDayKey(date, "date")}?
            Nothing can be booked or scheduled inside a closure.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-1">
          <Button
            onClick={() => isOpen(false)}
            className=""
            variant={"secondary"}
          >
            Cancel
          </Button>
          <Button
            disabled={isPending}
            onClick={handleBlockButton}
            variant={"destructive"}
          >
            Close {windowLabel} at {formatDayKey(date, "dayMonth")}{" "}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
