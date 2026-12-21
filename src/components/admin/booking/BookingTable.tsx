import DropMenuClient from "@/app/(admin)/admin/booking/view/[scheduleId]/DropMenuContent";
import {
  DataCell,
  DataRow,
  DataTable,
  EmptyState,
  MobileCard,
  ToneBadge,
  type DataColumn,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { TGetBookingsByScheduleId } from "@/db/data/dto/schedule/schedule";
import { formatIstDate } from "@/lib/datetime";
import { Plus, Ticket } from "lucide-react";
import Link from "next/link";
import { collectedAmount, formatRupees, paymentState } from "./money";

export const BOOKING_COLUMNS: DataColumn[] = [
  { key: "n", header: "#", className: "w-10", hideBelow: "md" },
  { key: "guest", header: "Guest" },
  { key: "phone", header: "Phone", hideBelow: "md" },
  { key: "guests", header: "Guests", align: "right", className: "w-20" },
  { key: "split", header: "Adults / children / infants", hideBelow: "lg" },
  { key: "advance", header: "Advance", align: "right", hideBelow: "md" },
  { key: "total", header: "Total", align: "right", hideBelow: "sm" },
  { key: "mode", header: "Payment", hideBelow: "lg" },
  { key: "booked", header: "Booked on", hideBelow: "lg" },
  { key: "note", header: "Note", hideBelow: "lg" },
  { key: "actions", header: "Actions", srOnly: true, className: "w-12" },
];

type Booking = NonNullable<TGetBookingsByScheduleId>[number];

function guestCount(booking: Booking) {
  return booking.numOfAdults + booking.numOfChildren + booking.numOfBaby;
}

/** How much of the fare is in — see `paymentState`. Mode is shown separately. */
function PaymentBadge({ booking }: { booking: Booking }) {
  const state = paymentState(booking.payment);
  return <ToneBadge tone={state.tone}>{state.label}</ToneBadge>;
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** "5 guests: 3 adults, 2 children". Zero groups are left out. */
function guestSplit(booking: Booking) {
  const parts = [
    booking.numOfAdults ? plural(booking.numOfAdults, "adult", "adults") : null,
    booking.numOfChildren
      ? plural(booking.numOfChildren, "child", "children")
      : null,
    booking.numOfBaby ? plural(booking.numOfBaby, "infant", "infants") : null,
  ].filter(Boolean);
  const total = plural(guestCount(booking), "guest", "guests");
  return parts.length > 1 ? `${total}: ${parts.join(", ")}` : total;
}

export default async function BookingTable({
  bookings,
  scheduleId,
}: {
  bookings: TGetBookingsByScheduleId;
  scheduleId: string;
}) {
  const rows = bookings ?? [];
  return (
    <DataTable
      caption="Bookings on this sailing"
      columns={BOOKING_COLUMNS}
      bounded={false}
      cards={rows.map((booking, i) => (
        <MobileCard
          key={`card-${booking.id}-${i}`}
          title={booking.user.name}
          meta={[
            booking.user.contact,
            guestSplit(booking),
            // "₹500 paid via GPAY. Note: ..." — the note is free text, so it is
            // labelled; "₹0 advance. Via aslu" read as if "Via aslu" were the mode.
            [
              `${formatRupees(collectedAmount(booking.payment))} paid${
                booking.payment?.modeOfPayment
                  ? ` via ${booking.payment.modeOfPayment}`
                  : ""
              }`,
              booking.description ? `Note: ${booking.description}` : null,
            ]
              .filter(Boolean)
              .join(". "),
          ]}
          status={<PaymentBadge booking={booking} />}
          value={formatRupees(booking.payment?.totalAmount)}
          menu={
            <DropMenuClient
              BookingId={booking.id}
              scheduleId={scheduleId}
              guestName={booking.user.name}
            />
          }
        />
      ))}
      isEmpty={rows.length === 0}
      empty={
        <EmptyState
          icon={Ticket}
          title="No bookings on this sailing"
          description="Online bookings appear here once paid. Add a phone or walk-in booking yourself."
          action={
            <Button asChild size="sm">
              <Link href={`/admin/booking/add/${scheduleId}`}>
                <Plus className="mr-1.5 size-4" aria-hidden />
                Add booking
              </Link>
            </Button>
          }
        />
      }
    >
      {rows.map((booking, i) => {
        const guests = guestCount(booking);
        return (
          <DataRow key={`aa-${booking.id}-view-booking-table-row-${i}`}>
            <DataCell
              hideBelow="md"
              className="tabular-nums text-muted-foreground"
            >
              {i + 1}
            </DataCell>
            <DataCell className="min-w-[10rem]">
              <span className="block font-medium">{booking.user.name}</span>
              {/* Folded in for the columns hidden at this width. */}
              <span className="block text-xs text-muted-foreground tabular-nums md:hidden">
                {booking.user.contact}
              </span>
              <span className="block text-xs text-muted-foreground tabular-nums sm:hidden">
                {formatRupees(collectedAmount(booking.payment))} of{" "}
                {formatRupees(booking.payment?.totalAmount)}
              </span>
            </DataCell>
            <DataCell hideBelow="md" className="whitespace-nowrap tabular-nums">
              {booking.user.contact}
            </DataCell>
            <DataCell numeric>{guests}</DataCell>
            <DataCell
              hideBelow="lg"
              className="tabular-nums text-muted-foreground"
            >
              {booking.numOfAdults} / {booking.numOfChildren} /{" "}
              {booking.numOfBaby}
            </DataCell>
            {/* A RESERVED hold has no Payments row yet, so nothing has
                been collected against it: zero is the honest figure. */}
            <DataCell numeric hideBelow="md">
              {formatRupees(collectedAmount(booking.payment))}
            </DataCell>
            <DataCell numeric hideBelow="sm" className="font-medium">
              {formatRupees(booking.payment?.totalAmount)}
            </DataCell>
            <DataCell hideBelow="lg">
              <PaymentBadge booking={booking} />
              {booking.payment?.modeOfPayment ? (
                <span className="mt-1 block text-xs text-muted-foreground">
                  Via {booking.payment.modeOfPayment}
                </span>
              ) : null}
            </DataCell>
            <DataCell hideBelow="lg" className="whitespace-nowrap tabular-nums">
              {formatIstDate(booking.createdAt, "dateSlash")}
            </DataCell>
            <DataCell hideBelow="lg" className="max-w-[16rem]">
              <span
                className="line-clamp-2 text-muted-foreground"
                title={booking.description ?? undefined}
              >
                {booking.description}
              </span>
            </DataCell>
            <DataCell align="right" className="py-1">
              <DropMenuClient
                BookingId={booking.id}
                scheduleId={scheduleId}
                guestName={booking.user.name}
              />
            </DataCell>
          </DataRow>
        );
      })}
    </DataTable>
  );
}
