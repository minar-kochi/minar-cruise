import BookingConfigForm from "@/components/admin/booking-config/BookingConfigForm";
import { AdminPage } from "@/components/admin/ui";

export default function BookingSettingsPage() {
  return (
    <AdminPage
      title="Booking rules"
      description="Capacity, booking cut-off and minimum party size. Saving updates the public site straight away."
      width="form"
    >
      <BookingConfigForm />
    </AdminPage>
  );
}
