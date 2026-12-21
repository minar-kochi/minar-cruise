import GenerateBookingLinkForm from "@/components/admin/booking-link/GenerateBookingLinkForm";
import { AdminPage } from "@/components/admin/ui";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Generate booking link" };

/**
 * `default` width, not `form`: from `xl` the form sits beside a sticky summary
 * of what the customer will pay, and 768px cannot hold both columns. Below
 * `xl` the page is one column and the summary is a bar at the bottom.
 */
export default function GenerateBookingLinkPage() {
  return (
    <AdminPage
      title="Generate booking link"
      description="Send a customer a link to pay while you are on the call. The booking is added as soon as they pay."
      back={{ href: "/admin/booking-links", label: "Booking links" }}
      width="default"
    >
      <GenerateBookingLinkForm />
    </AdminPage>
  );
}
