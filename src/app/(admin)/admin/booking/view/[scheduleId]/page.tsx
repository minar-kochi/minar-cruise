import BookingPageWrapper from "@/components/admin/booking/BookingPageWrapper";
import { BOOKING_COLUMNS } from "@/components/admin/booking/BookingTable";
import { AdminPage, DataTable } from "@/components/admin/ui";
import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Sailing bookings" };

interface IViewBooking {
  params: {
    scheduleId: string;
  };
  searchParams: {
    [key in string]: string;
  };
}

export default async function ViewBooking({
  params: { scheduleId },
  searchParams,
}: IViewBooking) {
  return (
    <Suspense
      fallback={
        <AdminPage
          title="Sailing bookings"
          back={{ href: "/admin/booking", label: "Bookings by sailing" }}
          width="full"
        >
          <DataTable
            columns={BOOKING_COLUMNS}
            cards={null}
            isLoading
            skeletonRows={6}
          />
        </AdminPage>
      }
    >
      <BookingPageWrapper scheduleId={scheduleId} />
    </Suspense>
  );
}
