import BookingLinkTable from "@/components/admin/booking-link/BookingLinkTable";
import { AdminPage } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Booking links" };

export default function BookingLinksPage() {
  return (
    <AdminPage
      title="Booking links"
      description="Payment links sent to customers. Each one is single use and stops working once paid."
      width="full"
      actions={
        <Button asChild>
          <Link href="/admin/booking-links/new">
            <Plus className="mr-1.5 size-4" aria-hidden />
            Generate link
          </Link>
        </Button>
      }
    >
      <BookingLinkTable />
    </AdminPage>
  );
}
