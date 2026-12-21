"use client";
import { cn } from "@/lib/utils";
import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import { trpc } from "@/app/_trpc/client";
import { Ban } from "lucide-react";
import React, { useState } from "react";
import { formatDayKey, formatIstMinutesRange } from "@/lib/datetime";
import { ConfirmDialog, DangerButton } from "@/components/admin/ui";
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
  onInvalid,
  onClosed,
  size,
  className,
}: {
  wholeDay?: boolean;
  /** Called instead of opening the confirm when the window has no times. */
  onInvalid?: () => void;
  /** After the closure is saved (the phone sheet closes on it). */
  onClosed?: () => void;
  size?: "sm" | "default";
  className?: string;
}) {
  const [open, isOpen] = useState(false);
  const date = useAppSelector((state) => state.schedule.date);
  // The composer's draft — the same inputs the admin describes a departure with.
  const timer = useAppSelector((state) => scheduleTimeDraft(state, null));
  const { invalidate: InvalidateScheduleInfinity } =
    trpc.useUtils().admin.schedule.getSchedulesInfinity;
  const { invalidate } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;
  const dispatch = useAppDispatch();

  const hasWindow = timer.startMinutes != null && timer.endMinutes != null;
  const windowLabel = wholeDay
    ? "the whole day"
    : timer.startMinutes != null && timer.endMinutes != null
      ? formatIstMinutesRange(timer.startMinutes, timer.endMinutes)
      : "the selected window";

  const router = useRouter();
  const { mutateAsync } =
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

        router.refresh();
        toast.success(wholeDay ? "Day closed." : "Closed for those hours.");
        onClosed?.();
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
      return mutateAsync({
        ScheduleDate: date,
        overrideStartMinutes: null,
        overrideEndMinutes: null,
      });
    }

    // `== null` not falsiness: 0 is midnight, a legal start for a closure.
    if (timer.startMinutes == null || timer.endMinutes == null) {
      toast.error("Set the hours to close first.");
      return;
    }
    return mutateAsync({
      ScheduleDate: date,
      overrideStartMinutes: timer.startMinutes,
      overrideEndMinutes: timer.endMinutes,
    });
  };

  return (
    <>
      <DangerButton
        type="button"
        size={size}
        className={cn("gap-1.5", className)}
        onClick={() => {
          if (!wholeDay && !hasWindow) {
            onInvalid?.();
            return;
          }
          isOpen(true);
        }}
      >
        <Ban className="size-4" aria-hidden />
        {/* Never "Close this window": inside a sheet it reads as "dismiss
            this panel", when it actually shuts the boat for those hours. */}
        {wholeDay ? "Close day" : "Close for these hours"}
      </DangerButton>
      <ConfirmDialog
        open={open}
        onOpenChange={isOpen}
        title={
          wholeDay
            ? `Close ${formatDayKey(date, "dateLongWeekday")} for the whole day?`
            : `Close ${windowLabel} on ${formatDayKey(date, "dateLongWeekday")}?`
        }
        description={
          wholeDay
            ? "Nothing can be booked or scheduled on this date until you reopen it."
            : "Nothing can be booked or scheduled inside this window until you reopen it."
        }
        confirmLabel={wholeDay ? "Close day" : "Close for these hours"}
        pendingLabel="Closing"
        onConfirm={handleBlockButton}
      />
    </>
  );
}
