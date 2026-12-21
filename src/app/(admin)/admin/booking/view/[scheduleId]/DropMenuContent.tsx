"use client";
import React, { useState } from "react";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import DeleteBookingButton from "@/components/admin/booking/DeleteBookingButton";
import { trpc } from "@/app/_trpc/client";
import toast from "react-hot-toast";
import { TRPCError } from "@trpc/server";
import {
  ArrowRightLeft,
  Mail,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";

/**
 * The row actions for one booking: a kebab menu plus the delete confirmation,
 * which lives outside the menu so closing the menu cannot unmount it.
 */
export default function DropMenuClient({
  BookingId,
  scheduleId,
  guestName,
}: {
  BookingId: string;
  scheduleId: string;
  guestName?: string;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { mutate: resendEmailMutation, isPending: isResendingEmail } =
    trpc.admin.booking.resendConfirmationEmail.useMutation({
      onSuccess(data, variables, context) {
        if (data.isAdminFailed) {
          toast.error("Sent to the guest, but the copy to the admin failed.");
        } else {
          toast.success("Confirmation email sent.");
        }
      },
      onError(error, variables, context) {
        if (error instanceof TRPCError) {
          toast.error(error.message);
          return;
        }
        toast.error("Couldn't send the email. Try again.");
      },
    });
  const resendEmail = (bookingId: string) => {
    if (isResendingEmail) return;

    const loadingToast = toast.loading("Sending email");
    resendEmailMutation(
      { bookingId },
      {
        onSettled: () => {
          toast.dismiss(loadingToast);
        },
      },
    );
  };
  return (
    <>
      {/* Non-modal so handing focus to the confirm dialog never leaves the page inert. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            // 44px tap target on the phone card; the table's 32px from md.
            className="size-11 md:size-8"
            title="Booking actions"
            aria-label={`Actions for ${guestName ?? "this booking"}`}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem asChild>
            <Link href={`/admin/booking/update/${BookingId}`}>
              <Pencil className="mr-2 size-4" aria-hidden />
              Edit booking
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link
              href={{
                pathname: `/admin/booking/change/${BookingId}`,
                query: { scheduleId },
              }}
            >
              <ArrowRightLeft className="mr-2 size-4" aria-hidden />
              Move to another sailing
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={isResendingEmail}
            onSelect={() => resendEmail(BookingId)}
          >
            <Mail className="mr-2 size-4" aria-hidden />
            Resend confirmation email
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-danger focus:bg-danger-subtle focus:text-danger"
            onSelect={() => setConfirmDelete(true)}
          >
            <Trash2 className="mr-2 size-4" aria-hidden />
            Delete booking
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteBookingButton
        BookingId={BookingId}
        ScheduleId={scheduleId}
        guestName={guestName}
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
      />
    </>
  );
}
