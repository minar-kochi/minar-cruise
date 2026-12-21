"use client";

import React from "react";
import { trpc } from "@/app/_trpc/client";
import toast from "react-hot-toast";
import { useRouter } from "next/navigation";
import { ConfirmDialog, DangerButton } from "@/components/admin/ui";
import { Trash2 } from "lucide-react";

interface IDeleteBookingButton {
  BookingId: string;
  ScheduleId: string;
  guestName?: string;
  /**
   * Controlled from a row menu. Leave both out to render a standalone
   * "Delete booking" DangerButton that opens the dialog itself.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}
export default function DeleteBookingButton({
  BookingId,
  ScheduleId,
  guestName,
  open,
  onOpenChange,
}: IDeleteBookingButton) {
  const router = useRouter();
  const { invalidate: invalidateBookingSchedule } =
    trpc.useUtils().admin.booking.bookingScheduleInfinity;
  const { mutateAsync: deleteBooking } =
    trpc.admin.booking.deleteBooking.useMutation({
      onError(error) {
        toast.error(`Couldn't delete the booking. ${error.message}`, {
          duration: 6000,
        });
      },
      async onSuccess() {
        // Only once the server has confirmed it (it used to fire on click).
        toast.success("Booking deleted.");
        await invalidateBookingSchedule(undefined, {
          type: "all",
        });

        router.refresh();
      },
    });

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={
        open === undefined ? (
          <DangerButton size="sm">
            <Trash2 className="mr-1.5 size-4" aria-hidden />
            Delete booking
          </DangerButton>
        ) : undefined
      }
      title={
        guestName ? `Delete ${guestName}'s booking?` : "Delete this booking?"
      }
      description="The booking is removed and its seats are freed on this sailing. This cannot be undone."
      confirmLabel="Delete booking"
      pendingLabel="Deleting"
      onConfirm={() => deleteBooking({ bookingId: BookingId })}
    />
  );
}
