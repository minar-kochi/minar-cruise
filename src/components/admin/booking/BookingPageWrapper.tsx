import {
  getBookingsByScheduleId,
  TGetBookingsByScheduleId,
} from "@/db/data/dto/schedule/schedule";
import MoveAllBookingsButton from "@/components/admin/booking/MoveAllBookingsButton";
import DownloadBookingButton from "@/components/excel/DownloadBookingButton";
import BookingTable from "@/components/admin/booking/BookingTable";
import { AdminPage } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import {
  dayKeyOfDateColumn,
  formatDayKey,
  formatIstRange,
} from "@/lib/datetime";
import { Plus } from "lucide-react";
import Link from "next/link";
import { collectedAmount, formatRupees } from "./money";

export default async function BookingPageWrapper({
  scheduleId,
}: {
  scheduleId: string;
}) {
  const bookings: TGetBookingsByScheduleId =
    await getBookingsByScheduleId(scheduleId);

  const count = bookings?.length ?? 0;
  // Every row shares the sailing, so the first one names it.
  const sailing = bookings?.[0]?.schedule;
  const guests =
    bookings?.reduce(
      (n, b) => n + b.numOfAdults + b.numOfChildren + b.numOfBaby,
      0,
    ) ?? 0;
  const advance =
    bookings?.reduce((n, b) => n + collectedAmount(b.payment), 0) ?? 0;
  const billed =
    bookings?.reduce((n, b) => n + (b.payment?.totalAmount ?? 0), 0) ?? 0;

  return (
    <AdminPage
      title={
        sailing
          ? `Bookings for ${formatDayKey(dayKeyOfDateColumn(sailing.day), "dateLongWeekday")}`
          : "Sailing bookings"
      }
      description={
        sailing ? (
          <>
            <span className="tabular-nums">
              {formatIstRange(sailing.startsAt, sailing.endsAt)}
            </span>
            {" · "}
            {count} {count === 1 ? "booking" : "bookings"}, {guests}{" "}
            {guests === 1 ? "guest" : "guests"}.{" "}
            <span className="tabular-nums">
              {formatRupees(advance)} advance of {formatRupees(billed)} billed.
            </span>
          </>
        ) : (
          "No bookings on this sailing yet."
        )
      }
      back={{ href: "/admin/booking", label: "Bookings by sailing" }}
      width="full"
      actions={
        <>
          {count ? <DownloadBookingButton tableData={bookings} /> : null}
          <MoveAllBookingsButton
            disabled={!count}
            scheduleId={scheduleId}
            bookingCount={count}
          />
          <Button asChild>
            <Link href={`/admin/booking/add/${scheduleId}`}>
              <Plus className="mr-1.5 size-4" aria-hidden />
              Add booking
            </Link>
          </Button>
        </>
      }
    >
      <BookingTable scheduleId={scheduleId} bookings={bookings} />
    </AdminPage>
  );
}
