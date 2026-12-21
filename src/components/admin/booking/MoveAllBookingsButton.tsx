"use client";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import ScheduleDatePicker from "../dashboard/Schedule/ScheduleDatePicker";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { scheduleIdAndPackageTitleSelector } from "@/lib/features/schedule/selector";
import { useState } from "react";
import toast from "react-hot-toast";
import { trpc } from "@/app/_trpc/client";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { moveAllBookingsSchema } from "@/lib/validators/Booking";
import { ZodError } from "zod";
import {
  ConfirmDialog,
  DangerButton,
  FormField,
} from "@/components/admin/ui";
import { ArrowRightLeft } from "lucide-react";

interface IMoveAllBookingsButton {
  disabled?: boolean;
  scheduleId: string;
  className?: string;
  /** For the dialog copy only. */
  bookingCount?: number;
}

/** Thrown to keep the dialog open after a validation message. */
class Handled extends Error {}

export default function MoveAllBookingsButton({
  disabled,
  scheduleId,
  className,
  bookingCount,
}: IMoveAllBookingsButton) {
  const router = useRouter();
  const [changeToScheduleId, setChangeToScheduleId] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const schedulesData = useAppSelector((state) =>
    scheduleIdAndPackageTitleSelector(state),
  );
  const { invalidate: InvalidateBookingSchedule } =
    trpc.useUtils().admin.booking;
  const { mutateAsync } =
    trpc.admin.booking.transferAllBookingsToASpecificSchedule.useMutation({
      async onSuccess() {
        toast.success("All bookings moved.");
        InvalidateBookingSchedule();
        router.push(`/admin/booking`);
      },
      onError(error) {
        toast.error(error.message, { duration: 6000 });
      },
    });

  async function handleClick() {
    setFieldError(null);
    let parsed: { fromScheduleId: string; toScheduleId: string };
    try {
      const unSafeData = {
        fromScheduleId: scheduleId,
        toScheduleId: changeToScheduleId,
      };

      if (changeToScheduleId === "") {
        setFieldError("Choose the sailing to move the bookings to.");
        throw new Handled();
      }

      parsed = moveAllBookingsSchema.parse(unSafeData);
    } catch (error) {
      if (error instanceof Handled) throw error;
      console.log(error);
      if (error instanceof ZodError) {
        setFieldError(error.issues[0].message);
        throw new Handled();
      }
      toast.error("Something went wrong.");
      throw new Handled();
    }

    await mutateAsync({
      fromScheduleId: parsed.fromScheduleId,
      toScheduleId: parsed.toScheduleId,
    });
  }

  const n = bookingCount;
  return (
    <ConfirmDialog
      trigger={
        <DangerButton disabled={disabled} className={cn(className)}>
          <ArrowRightLeft className="mr-1.5 size-4" aria-hidden />
          Move all bookings
        </DangerButton>
      }
      title={
        n
          ? `Move all ${n} ${n === 1 ? "booking" : "bookings"} to another sailing?`
          : "Move every booking to another sailing?"
      }
      description="Every booking on this sailing moves to the one you pick, if it has the seats. Guests are not told automatically, so let them know first."
      confirmLabel="Move bookings"
      pendingLabel="Moving"
      onOpenChange={(open) => {
        if (!open) {
          setFieldError(null);
          // The Select below is controlled by this value. It used to be
          // uncontrolled, so reopening the dialog showed the placeholder while
          // the previous pick was still held here — and "Move bookings" moved
          // everything to a sailing the admin could no longer see.
          setChangeToScheduleId("");
        }
      }}
      onConfirm={handleClick}
    >
      <div className="space-y-4">
        <div>
          <p className="text-sm font-medium leading-none">Date</p>
          <div className="mt-1.5">
            <ScheduleDatePicker />
          </div>
        </div>
        <Select
          value={changeToScheduleId}
          onValueChange={(v) => {
            setFieldError(null);
            setChangeToScheduleId(v);
          }}
        >
          <FormField
            id="move-all-to"
            label="Move to"
            help="Sailings on the date above. This sailing is greyed out."
            error={fieldError}
          >
            <SelectTrigger>
              <SelectValue placeholder="Choose a sailing" />
            </SelectTrigger>
          </FormField>
          <SelectContent>
            <SelectGroup>
              {schedulesData.map((item, i) => {
                return (
                  <SelectItem
                    key={item.label + item.value + i}
                    value={item.value}
                    disabled={item.value === scheduleId}
                  >
                    {item.label}
                  </SelectItem>
                );
              })}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </ConfirmDialog>
  );
}
