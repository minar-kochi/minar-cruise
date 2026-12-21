import OfflineBookingForm from "@/components/admin/booking/OfflineBookingForm";
import { AdminPage, EmptyState } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { findScheduleById } from "@/db/data/dto/schedule/schedule";
import { CalendarX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import React from "react";

export const metadata: Metadata = { title: "Add booking" };

interface IBookOfflineScheduleProps {
  params: {
    scheduleId: string;
  };
}
export default async function OfflineBooking({
  params: { scheduleId },
}: IBookOfflineScheduleProps) {
  const scheduleIdExists = await findScheduleById(scheduleId);
  if (!scheduleIdExists) {
    return (
      <AdminPage title="Add booking" width="form">
        <EmptyState
          icon={CalendarX}
          title="This sailing no longer exists"
          description="It may have been deleted. Pick a sailing from the list and add the booking there."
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
      title="Add booking"
      description="A phone or walk-in booking on this sailing."
      back={{ href: `/admin/booking/view/${scheduleId}`, label: "Sailing bookings" }}
      // Guest and payment side by side from lg.
      width="default"
    >
      <OfflineBookingForm scheduleId={scheduleId} type="ADD" />
    </AdminPage>
  );
}
