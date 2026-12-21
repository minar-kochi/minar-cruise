"use client";

import { Modal } from "./modal";
import ChangeBookingForm from "@/components/admin/booking/ChangeBookingForm";

export default function ChangeBookingModal({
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
    <Modal
      title="Move booking to another sailing"
      description="The guest is not told automatically. Let them know before you move it."
    >
      <ChangeBookingForm bookingId={bookingId} scheduleId={scheduleId} />
    </Modal>
  );
}
