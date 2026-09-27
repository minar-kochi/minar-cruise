import { $Enums, Prisma } from "@prisma/client";

/**
 * Which bookings hold a seat.
 *
 * Added by 2026-08-decouple-slots, which moved seat reservation to BEFORE the
 * Razorpay order. Until then "a booking exists" and "a seat is taken" were the
 * same statement, because a Booking row was only ever written by the order.paid
 * webhook. Now a row can exist without being paid, and the two questions have
 * come apart.
 *
 * This is the ONLY place the rule is written down. Six sites apply it:
 *
 *   MONEY (a wrong answer here oversells the boat)
 *     - db/data/dto/booking.ts            totalBookedSeats, order-time DTO
 *     - lib/helpers/resolveSailingForBooking.ts
 *     - server/routers/user/reserveBookingAndCreateOrder.ts   under FOR UPDATE
 *     - app/api/webhook/v2/razorpay/confirm-paid-booking.ts   under FOR UPDATE
 *
 *   DISPLAY (a wrong answer here invents a full boat and refuses a real sale)
 *     - server/routers/user/user.ts       the public calendar month query
 *     - db/data/dto/bookingLink.ts        getSelectableSchedulesForLink
 *
 * KNOWN GAP, deliberate for now: eight admin-side reads still count every
 * Booking row regardless of status — the offline-booking and update-booking
 * capacity gates in server/routers/admin/booking.ts, BookingSchedulesTotalCounts
 * in db/data/dto/booking.ts, and five reads in db/data/dto/schedule/schedule.ts.
 * They fail in the safe direction (a phantom full boat, never an oversell), but
 * they are not covered by anything here. Do not read this file as proof that a
 * given seat count is correct — check the call site.
 */

/**
 * Settled holds: they consume a seat with no further condition.
 *
 * ADMIN_HOLD is here deliberately. Those are the block-out rows an admin writes
 * to take the boat off the market — 137 of them in production, carrying 11,550
 * adults under `CLOSED` alone. If they stopped consuming capacity, every date
 * an admin had closed this way would silently reopen.
 */
export const SETTLED_SEAT_STATUSES = [
  $Enums.BOOKING_STATUS.CONFIRMED,
  $Enums.BOOKING_STATUS.ADMIN_HOLD,
] as const;

/**
 * Prisma filter for "this booking is currently holding a seat".
 *
 * A RESERVED booking counts only while its hold is live. Expiry is evaluated
 * HERE, on read, rather than by a sweep that flips rows to EXPIRED — so there
 * is no cron to fall behind and no window in which lapsed holds still block the
 * boat.
 *
 * `BOOKING_STATUS.EXPIRED` is RESERVED FOR FUTURE USE: nothing writes it and no
 * query filters on it. A lapsed hold is identified by `holdExpiresAt`, never by
 * status — which is the whole point of evaluating it on read. (An earlier
 * version of this comment claimed EXPIRED was there "for forensics and for the
 * admin list"; it was not, and the admin list does not distinguish a lapsed
 * hold from a live one.)
 *
 * Pass `now` explicitly from a caller that already has one, so a single request
 * cannot straddle the boundary and count a hold in one query but not the next.
 */
export function seatConsumingBookingWhere(
  now: Date = new Date(),
): Prisma.BookingWhereInput {
  return {
    OR: [
      { status: { in: [...SETTLED_SEAT_STATUSES] } },
      { status: $Enums.BOOKING_STATUS.RESERVED, holdExpiresAt: { gt: now } },
    ],
  };
}

/**
 * The same rule as raw SQL, for the payment-time guard.
 *
 * `handle-order-paid` counts seats inside a transaction that has already taken
 * `SELECT ... FOR UPDATE` on the Schedule row, and Prisma cannot express
 * `FOR UPDATE`, so that path is hand-written `$queryRaw`. It must agree with
 * `seatConsumingBookingWhere` exactly — CHANGE BOTH OR NEITHER.
 *
 * `now()` rather than a parameter: inside the locked transaction the database's
 * clock is the one that matters, and it is the same clock the row lock is
 * serialised against.
 */
export const SEAT_CONSUMING_SQL = Prisma.sql`(
  "status" IN ('CONFIRMED', 'ADMIN_HOLD')
  OR ("status" = 'RESERVED' AND "holdExpiresAt" > now())
)`;

/** Seats a party occupies. Infants included — they are still bodies on a boat. */
export function partySize(b: {
  numOfAdults: number;
  numOfChildren: number;
  numOfBaby: number;
}): number {
  return b.numOfAdults + b.numOfChildren + b.numOfBaby;
}
