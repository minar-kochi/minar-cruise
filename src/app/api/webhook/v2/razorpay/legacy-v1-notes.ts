import { db } from "@/db";
import { Events } from "@prisma/client";
import { OrderPaidEventError } from "@/class/razorpay/OrderPaidError";
import { TRazorpayNotesV1 } from "@/Types/razorpay/type";
import { deriveScheduleInstants } from "@/lib/helpers/scheduleInstants";
import { dayKeyToDateColumn, istDayKeyOf, parseIstDayKey } from "@/lib/datetime";
import { getBookingConfig } from "@/lib/helpers/config/getBookingConfig";
import { RazorpayWebhookEvent } from "./razer-pay.types";

/**
 * TEMPORARY — delete one release after 2026-08-decouple-slots ships.
 *
 * Drains orders created by the previous version, whose notes carried the whole
 * booking and whose Booking row was never written. It materialises the row that
 * version would have produced, then returns its id so the caller can confirm it
 * through the SAME path as a current order. That is the point of the shape:
 * there is one way to confirm a booking, and this is not a second one.
 *
 * The window it has to cover is a Razorpay checkout session — minutes — not a
 * booking lead time, because nothing persists notes between order and payment.
 *
 * Idempotent: a redelivery finds the row it created last time and returns it.
 */
export async function materialiseLegacyBooking({
  notes,
  event,
  payload,
}: {
  notes: TRazorpayNotesV1;
  event: Events;
  payload: RazorpayWebhookEvent["payload"];
}): Promise<string> {
  const existing = await db.booking.findUnique({
    where: { id: notes.bookingId },
    select: { id: true },
  });
  if (existing) return existing.id;

  console.warn(
    `[razorpay:order.paid] legacy v1 notes for booking ${notes.bookingId} — materialising pre-migration order`,
  );

  const pkg = await db.package.findUnique({
    where: { id: notes.packageId },
    select: { id: true, startMinutesIst: true, duration: true },
  });
  if (!pkg) {
    throw legacyFailure(event, payload, `package ${notes.packageId} not found`);
  }

  // The v1 notes named a schedule directly on the existing path. Prefer it —
  // it is the only unambiguous thing in there.
  let scheduleId = notes.scheduleId
    ? (
        await db.schedule.findUnique({
          where: { id: notes.scheduleId },
          select: { id: true },
        })
      )?.id
    : undefined;

  if (!scheduleId) {
    /**
     * The old `schedule.create` path. It resolved by `(day, slot)`, which no
     * longer exists — so this resolves by the package's own departure window on
     * that date, which is what the slot stood for anyway.
     */
    const dayKey = parseIstDayKey(notes.scheduledDate ?? notes.date ?? "");
    if (!dayKey) {
      throw legacyFailure(event, payload, "notes carried no usable date");
    }
    const instants = deriveScheduleInstants({
      day: dayKey,
      packageStartMinutesIst: pkg.startMinutesIst,
      packageDurationMinutes: pkg.duration,
    });
    if (!instants.startsAt || !instants.endsAt) {
      throw legacyFailure(event, payload, "could not derive a departure");
    }

    const found = await db.schedule.findFirst({
      where: {
        startsAt: { lt: instants.endsAt },
        endsAt: { gt: instants.startsAt },
        packageId: pkg.id,
      },
      select: { id: true },
    });

    scheduleId =
      found?.id ??
      (
        await db.schedule.create({
          data: {
            day: dayKeyToDateColumn(istDayKeyOf(instants.startsAt)),
            startsAt: instants.startsAt,
            endsAt: instants.endsAt,
            packageId: pkg.id,
            scheduleStatus: "AVAILABLE",
            isTimeOverridden: false,
          },
          select: { id: true },
        })
      ).id;
  }

  /**
   * A hold is set even though the caller confirms this row on the very next
   * line. It is the crash window that matters: if confirmation throws in
   * between, a RESERVED row with a NULL `holdExpiresAt` is permanent — it
   * consumes zero seats (`holdExpiresAt > now()` is false for NULL), nothing
   * sweeps it because expiry is lazy by design, and 005_verify.sql counts it as
   * the `reserved_without_expiry` anomaly. With a hold it simply lapses.
   */
  const { reservationHoldMinutes } = await getBookingConfig();

  const booking = await db.booking.create({
    data: {
      id: notes.bookingId,
      // RESERVED, not CONFIRMED: the caller confirms it immediately afterwards,
      // and going through that path is what writes the Payments row, the Events
      // metadata and the emails.
      status: "RESERVED",
      holdExpiresAt: new Date(Date.now() + reservationHoldMinutes * 60_000),
      quotedTotalPaise: payload.order.entity.amount_paid,
      razorpayOrderId: payload.order.entity.id,
      numOfAdults: notes.adultCount,
      numOfChildren: notes.childCount,
      numOfBaby: notes.babyCount,
      description: "Online Payment",
      schedule: { connect: { id: scheduleId } },
      user: {
        connectOrCreate: {
          where: { id: notes.userId },
          create: {
            id: notes.userId,
            name: notes.name,
            email: notes.email,
            contact: payload.payment.entity.contact ?? null,
          },
        },
      },
    },
    select: { id: true },
  });

  /**
   * Re-attach the payment link, if this legacy order came from one.
   *
   * Was `BookingLink: { connect: ... }` inside the create above, which set
   * `BookingLink.bookingId` — the column the schema reserves for the order.paid
   * webhook and that `assertLinkUsable` reads as "already paid for". The same
   * defect as the one `reserveBookingAndCreateOrder` carried: here the window
   * is only as wide as the caller's own confirm step, but if that step throws
   * the link is left ACTIVE with a bookingId, which is precisely the bricked
   * state. `confirmPaidBooking` settles the link itself, so all this has to do
   * is give it the route in.
   *
   * `updateMany` rather than `update`: a notes payload naming a link that no
   * longer exists must not fail a delivery whose money is already captured.
   * The booking is still confirmed; it is simply recorded as an ordinary
   * full payment, which is what a link-less order looks like anyway.
   */
  if (notes.bookingLinkId) {
    await db.bookingLink.updateMany({
      where: { id: notes.bookingLinkId },
      data: { reservedBookingId: booking.id },
    });
  }

  return booking.id;
}

function legacyFailure(
  event: Events,
  payload: RazorpayWebhookEvent["payload"],
  reason: string,
) {
  return new OrderPaidEventError({
    code: "LEGACY_NOTES_UNRESOLVABLE",
    fatality: {
      email: true,
      eventId: event.id,
      fatal: true,
      message: `legacy v1 order could not be materialised: ${reason}`,
      emailPayload: {
        type: "UNKNOWN_NOTES_EVENT",
        receiver: ["admin", "dev", "system"],
        payload: {
          paymentEntity: payload.payment.entity,
          eventFailedCount: event.FailedCount,
          eventId: event.eventId,
        },
      },
    },
  });
}
