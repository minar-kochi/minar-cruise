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
import { formatDayKey } from "@/lib/datetime";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import toast from "react-hot-toast";
import { useRouter } from "next/navigation";
import { setSyncDatabaseUpdatesScheduleDeletion } from "@/lib/features/schedule/ScheduleSlice";
import type { TSailingProps } from "./ScheduleSelector";

export default function ScheduleDeleteButton({
  scheduleId,
  label,
}: TSailingProps & { label: string }) {
  const [open, isOpen] = useState(false);

  const date = useAppSelector((state) => state.schedule.date);

  const { invalidate: InvalidateScheduleInfinity } =
    trpc.useUtils().admin.schedule.getSchedulesInfinity;

  const { invalidate } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;

  const dispatch = useAppDispatch();

  const router = useRouter();
  const { mutate, isPending } =
    trpc.admin.schedule.deleteScheduleById.useMutation({
      async onSuccess(data, variables, context) {
        await InvalidateScheduleInfinity(undefined, {
          type: "all",
        });
        const keyed = convertScheduleDataDateToDateString(data);
        await invalidate({ ScheduleDate: keyed.day });
        dispatch(setSyncDatabaseUpdatesScheduleDeletion(keyed));
        isOpen(false);
        router.refresh();
        toast.success("Schedule is Deleted.");
      },
      onError(error, variables, context) {
        toast.error(error.message);
      },
    });

  const handleDeleteButton = () => {
    // The id is the whole identity of the row now, so the two-step "is there a
    // schedule in this slot, and does it have an id?" probe collapses to one.
    if (!scheduleId) {
      toast.error("Schedule not found to be deleted.");
      return;
    }
    mutate({
      scheduleId,
    });
  };
  return (
    <Dialog open={open} onOpenChange={isOpen}>
      <DialogTrigger
        className={buttonVariants({
          variant: "destructive",
          className:
            "w-full my-2 gap-1 border-destructive border-2 text-destructive",
        })}
      >
        <Ban className="h-4 w-4 " />
        <p className="">Delete departure</p>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-red-600">Delete Schedule</DialogTitle>
          <DialogDescription className="">
            Are you sure to Delete {label} at {formatDayKey(date, "date")}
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
            onClick={handleDeleteButton}
            variant={"destructive"}
          >
            Delete at {formatDayKey(date, "dayMonth")}{" "}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
