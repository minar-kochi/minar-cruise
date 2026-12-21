import OfflineBookingForm from "@/components/admin/booking/OfflineBookingForm";
import { AdminPage, EmptyState } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { getBookedDetails } from "@/db/data/dto/booking";
import { SearchX } from "lucide-react";
import type { Metadata } from "next";
import { unstable_noStore as noStore } from "next/cache";
import Link from "next/link";

export const metadata: Metadata = { title: "Edit booking" };

interface IUpdateBookingProps {
  params: { bookingId: string };
  searchParams: { scheduleId: string };
}

export default async function UpdateBooking({
  params: { bookingId },
  searchParams: { scheduleId },
}: IUpdateBookingProps) {
  noStore();
  // fetch booking data and related fields of payment that is neeeded in the form.
  const bookedDetails = await getBookedDetails(bookingId);
  if (!bookedDetails) {
    return (
      <AdminPage title="Edit booking" width="form">
        <EmptyState
          icon={SearchX}
          title="Booking not found"
          description="It may have been deleted or moved. Open it again from its sailing."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/booking">Bookings by sailing</Link>
            </Button>
          }
        />
      </AdminPage>
    );
  }

  return (
    <AdminPage
      title={`Edit ${bookedDetails.user.name}'s booking`}
      back={{
        href: `/admin/booking/view/${bookedDetails.scheduleId}`,
        label: "Sailing bookings",
      }}
      // Guest and payment side by side from lg.
      width="default"
    >
      <OfflineBookingForm
        scheduleId={bookedDetails.scheduleId}
        type="UPDATE"
        prefillData={bookedDetails}
      />
    </AdminPage>
  );
}
