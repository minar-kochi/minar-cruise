import { db } from "@/db";
import { dayKeyOfDateColumn, formatDayKey } from "@/lib/datetime";
import { Events } from "@prisma/client";
import { OrderPaidEventError } from "@/class/razorpay/OrderPaidError";
import { MAX_EVENT_RETRY_WEBHOOK_COUNT } from "@/constants/config";
import { TGetPackageTimeAndDuration } from "@/db/data/dto/package";
import { buildPaymentCreateInput } from "@/lib/helpers/razorpay/buildPaymentCreateInput";
import { getBookingLinkForWebhook } from "@/db/data/dto/bookingLink";
import { executeTransactionWithRetry } from "./retry-utility";
import { SEAT_CONSUMING_SQL } from "@/lib/helpers/seatConsumption";
import {
  assessScheduleAtPayment,
  describeAssessment,
  type ScheduleAssessment,
} from "./capacity-guard";
import {
  BOOKING_CONFIG_SINGLETON_ID,
  FALLBACK_BOOKING_DEFAULTS,
} from "@/lib/helpers/config/getBookingConfig";
import { OrderPaidEventPayload } from "./razer-pay-order-paid.types";
import { sendBookingConfirmationEmails } from "./confirmation-emails";
import { alertOnCapacityAnomaly } from "./capacity-alert";

/**
 * Mark a reserved booking paid.
 *
 * The only write path for `order.paid`. Both the current notes shape and the
 * legacy one converge here, so "what it means to confirm a booking" is written
 * down once.
 *
 * ## What is verified, and why that is the whole point
 *
 * `notes.bookingId` is a claim made by a payload we did not write. It is
 * checked against two facts we DID write, inside the transaction:
 *
 *   - `Booking.razorpayOrderId` must equal the order being paid. This is what
 *     stops a valid booking id being replayed against a different order.
 *   - `Booking.quotedTotalPaise` must equal `amount_paid`. This is what stops
 *     the amount being decided by the payload.
 *
 * Neither check existed before, because there was nothing to check against:
 * the booking was built FROM the payload.
 */
export async function confirmPaidBooking({
  bookingId,
  event,
  payload,
  orderEntity,
  packageDetail,
}: {
  bookingId: string;
  event: Events;
  payload: OrderPaidEventPayload;
  orderEntity: { id: string; amount_paid: number; notes?: unknown };
  packageDetail: TGetPackageTimeAndDuration | null;
}) {
  const paymentEntity = payload.payment.entity;

  try {
    const { booking, assessment } = await executeTransactionWithRetry(
      async () =>
        db.$transaction(
          async (tx) => {
            /**
             * Lock the booking BEFORE reading its status.
             *
             * Without this, two deliveries carrying different `Events.eventId`s
             * for the same order both read RESERVED, both fall past the
             * idempotency check below, and both write a Payments row. The
             * `Events.eventId` UNIQUE index does not help: the ids differ, so
             * `processEvent` lets both through as distinct events.
             *
             * Prisma cannot express FOR UPDATE, so this is raw. The second
             * transaction blocks here until the first commits and then reads
             * CONFIRMED, which is what makes the early return actually early.
             */
            await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE`;

            const existing = await tx.booking.findUnique({
              where: { id: bookingId },
              include: { schedule: true, user: true, payment: true },
            });

            if (!existing) {
              throw new OrderPaidEventError({
                code: "BOOKING_NOT_FOUND",
                fatality: {
                  email: true,
                  eventId: event.id,
                  fatal: true,
                  message: `order.paid names booking ${bookingId}, which does not exist`,
                  emailPayload: {
                    type: "UNKNOWN_NOTES_EVENT",
                    receiver: ["admin", "dev", "system"],
                    payload: {
                      paymentEntity,
                      eventFailedCount: event.FailedCount,
                      eventId: event.eventId,
                    },
                  },
                },
              });
            }

            /**
             * Idempotency. `Events.eventId` is UNIQUE and `processEvent` already
             * refuses a duplicate delivery, but a redelivery that slips past it
             * (a re-claimed PROCESSING row, say) must not double-write the
             * payment. Confirming twice is a no-op, not an error: the outcome
             * the caller wanted is already true.
             */
            if (existing.status === "CONFIRMED") {
              /**
               * Still settle the EVENT. Returning here without touching it left
               * this delivery's `Events` row at PROCESSING with no bookingId,
               * and `processEvent`'s four-minute stuck-event detector re-claims
               * a stale PROCESSING row — so the row would be retried for ever
               * against a booking that was already correct.
               */
              await tx.events.update({
                where: { id: event.id },
                data: { status: "SUCCESS", bookingId: existing.id },
              });
              return { booking: existing, assessment: null };
            }

            if (
              existing.razorpayOrderId &&
              existing.razorpayOrderId !== orderEntity.id
            ) {
              throw new OrderPaidEventError({
                code: "ORDER_BOOKING_MISMATCH",
                fatality: {
                  email: true,
                  eventId: event.id,
                  fatal: true,
                  message: `booking ${bookingId} was reserved against order ${existing.razorpayOrderId}, but order ${orderEntity.id} was paid`,
                  emailPayload: {
                    type: "UNKNOWN_NOTES_EVENT",
                    receiver: ["admin", "dev", "system"],
                    payload: {
                      paymentEntity,
                      eventFailedCount: event.FailedCount,
                      eventId: event.eventId,
                    },
                  },
                },
              });
            }

            /**
             * A mismatch here does NOT refuse the booking — the money is already
             * captured (`payment_capture: 1`), so refusing would leave a paid
             * customer with nothing. It is recorded and alerted exactly like a
             * capacity anomaly, which is the same trade-off for the same reason.
             */
            const amountMismatch =
              existing.quotedTotalPaise !== null &&
              existing.quotedTotalPaise !== orderEntity.amount_paid;

            /**
             * The link this booking was reserved against, if any.
             *
             * Found through `BookingLink.reservedBookingId`, NOT through the
             * `bookingId` back-reference this used to join on. `bookingId` is
             * written for the first time at settlement, forty lines below, and
             * means "this link has been paid" — `assertLinkUsable` refuses on
             * it. Populating it at reserve time (which
             * `reserveBookingAndCreateOrder` used to do by connecting the
             * relation) bricked every abandoned checkout.
             *
             * `reservedBookingId` is not UNIQUE in the schema, so this is a
             * findFirst — but at most one row can match. The value is a cuid
             * minted per reservation and written to exactly one link by
             * `user/bookingLink.createOrder`, and `BookingLink.bookingId` IS
             * unique, so the database also refuses to settle two links onto one
             * booking.
             *
             * The forgery property is unchanged, and now runs as a chain: the
             * ORDER_BOOKING_MISMATCH check above has already proved this booking
             * was reserved against the order being paid, and this row proves the
             * same booking was reserved against this link. A link therefore
             * still cannot be settled by a booking that was never reserved
             * against it — nor by an order it never quoted.
             */
            const reservedLink = await tx.bookingLink.findFirst({
              where: { reservedBookingId: bookingId },
              select: { id: true },
            });

            // Re-read through the DTO rather than trusting the row above: it is
            // what compares the link's own razorpayOrderId, and falls back to
            // recomputing from the price snapshot when the stored quote belongs
            // to a different order.
            const bookingLink = reservedLink
              ? await getBookingLinkForWebhook({
                  bookingLinkId: reservedLink.id,
                  razorpayOrderId: orderEntity.id,
                  adultCount: existing.numOfAdults,
                  childCount: existing.numOfChildren,
                })
              : null;

            const paymentCreateInput = await buildPaymentCreateInput({
              amountPaidPaise: orderEntity.amount_paid,
              bookingLink,
            });

            // Capacity is still assessed, still report-only. It can no longer
            // be the first time anyone looked — reserveBookingAndCreateOrder
            // took the same FOR UPDATE lock before the customer paid — so this
            // now catches drift (an admin closing a sailing mid-checkout), not
            // ordinary oversell.
            const counted = await tx.$queryRaw<{ seats: number }[]>`
              SELECT COALESCE(SUM("numOfAdults" + "numOfChildren" + "numOfBaby"), 0)::int AS seats
                FROM "Booking"
               WHERE "scheduleId" = ${existing.scheduleId}
                 AND "id" <> ${bookingId}
                 AND ${SEAT_CONSUMING_SQL}`;
            const cfg = await tx.bookingConfig.findUnique({
              where: { id: BOOKING_CONFIG_SINGLETON_ID },
              select: { maxBoatSeat: true },
            });

            const assessment = assessScheduleAtPayment({
              seatsAlreadyBooked: counted[0]?.seats ?? 0,
              adultCount: existing.numOfAdults,
              childCount: existing.numOfChildren,
              babyCount: existing.numOfBaby,
              maxBoatSeat:
                cfg?.maxBoatSeat ?? FALLBACK_BOOKING_DEFAULTS.maxBoatSeat,
              scheduleStatus: existing.schedule.scheduleStatus,
            });

            const anomalies = [
              ...assessment.anomalies,
              ...(amountMismatch ? (["AMOUNT_MISMATCH"] as const) : []),
            ];
            const flagged = anomalies.length > 0;

            const booking = await tx.booking.update({
              where: { id: bookingId },
              data: {
                status: "CONFIRMED",
                // The hold has served its purpose; a confirmed booking holds its
                // seats unconditionally.
                holdExpiresAt: null,
                payment: { create: paymentCreateInput },
              },
              include: { schedule: true, user: true, payment: true },
            });

            await tx.events.update({
              where: { id: event.id },
              data: {
                bookingId: booking.id,
                /**
                 * SUCCESS even when flagged, and that is deliberate. The booking
                 * is paid and recorded, which is what SUCCESS asserts. Marking
                 * it FAILED would send the next redelivery back through here,
                 * and it would keep failing against a booking that already
                 * exists. The anomaly belongs in `metadata`, not the status.
                 */
                status: "SUCCESS",
                metadata: flagged
                  ? { ...booking, capacityCheck: assessment, amountMismatch }
                  : booking,
                /**
                 * On the EVENT, not the booking.
                 *
                 * `[OVERSOLD] ...` is a greppable ops contract —
                 * capacity-guard.ts documents `WHERE description LIKE
                 * '[OVERSOLD]%'` as the query — and it belongs beside the
                 * delivery that observed the anomaly. Writing it to
                 * `Booking.description` clobbered "Online Payment", which is
                 * the field the schema explicitly says nothing should switch on
                 * any more; and when only `amountMismatch` was set it wrote the
                 * EMPTY STRING, because describeAssessment returns "" for zero
                 * capacity anomalies.
                 */
                ...(assessment.anomalies.length > 0
                  ? {
                      description: describeAssessment(
                        assessment,
                        existing.scheduleId,
                      ),
                    }
                  : {}),
              },
            });

            /**
             * Consume the link in the same transaction, so a booking can never
             * exist while its link is still payable.
             *
             * This is the ONLY writer of `BookingLink.bookingId` and
             * `BookingLink.paidAt`, which is what lets `assertLinkUsable` read
             * a non-null `bookingId` as proof of payment.
             */
            if (reservedLink) {
              await tx.bookingLink.update({
                where: { id: reservedLink.id },
                data: {
                  status: "PAID",
                  bookingId: booking.id,
                  paidAt: new Date(),
                },
              });
            }

            return { booking, assessment: flagged ? assessment : null };
          },
          { maxWait: 5000, timeout: 30000 },
        ),
      { maxRetries: 3, baseDelayMs: 1000, maxDelayMs: 8000, backoffMultiplier: 2 },
    );

    // Both of these run AFTER the commit and swallow everything: the customer
    // has been charged and the booking is recorded, so neither a mail outage
    // nor a template error may turn a good delivery into a failed one.
    if (assessment) {
      await alertOnCapacityAnomaly({
        assessment,
        scheduleId: booking.scheduleId,
        bookingId: booking.id,
        event,
        packageTitle: packageDetail?.title ?? "--",
        paymentEntity,
        customerName: booking.user.name,
        customerEmail: booking.user.email ?? "",
        scheduledDate: formatDayKey(
          dayKeyOfDateColumn(booking.schedule.day),
          "date",
        ),
      });
    }

    await sendBookingConfirmationEmails({ booking, packageDetail, paymentEntity });

    return booking;
  } catch (error) {
    if (error instanceof OrderPaidEventError) throw error;
    throw new OrderPaidEventError({
      code: "BOOKING_CREATE_FAILED",
      fatality: {
        email: true,
        eventId: event.id,
        fatal: event.FailedCount > MAX_EVENT_RETRY_WEBHOOK_COUNT,
        message: "Failed to confirm booking",
        emailPayload: {
          type: "FAILED_TO_CREATE_BOOKING",
          receiver: ["admin", "dev"],
          payload: {
            bookingId,
            eventId: event.id,
            RazerPayEventId: event.eventId,
            eventFailedCount: event.FailedCount,
            paymentEntity,
          },
        },
      },
    });
  }
}
