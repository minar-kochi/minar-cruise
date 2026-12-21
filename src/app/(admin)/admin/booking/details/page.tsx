import { AdminPage, EmptyState } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Ticket } from "lucide-react";
import Link from "next/link";

// Placeholder route: nothing links here yet. It used to render a hard-coded
// sample id, which read like a real booking.
export default function page({}) {
  return (
    <AdminPage title="Booking details" width="form">
      <EmptyState
        icon={Ticket}
        title="Open a booking from its sailing"
        description="Booking details live on each sailing's booking list."
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/booking">Bookings by sailing</Link>
          </Button>
        }
      />
    </AdminPage>
  );
}
