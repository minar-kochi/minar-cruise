"use client";

import ChangeBookingForm from "@/components/admin/booking/ChangeBookingForm";
import { AdminPage, AdminSection } from "@/components/admin/ui";

export default function ChangeBooking({
  params: { bookingId },
  searchParams: { scheduleId },
}: {
  params: {
    bookingId: string;
  };
  searchParams: {
    scheduleId: string;
  };
}) {
  return (
    <AdminPage
      title="Move booking to another sailing"
      description="The guest is not told automatically. Let them know before you move it."
      width="form"
    >
      <AdminSection>
        <ChangeBookingForm
          bookingId={bookingId}
          scheduleId={scheduleId}
          warnWithoutCurrentSchedule
          wide
        />
      </AdminSection>
    </AdminPage>
  );
}
