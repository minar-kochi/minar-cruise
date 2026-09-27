/**
 * The capacity and slot-status check that runs at PAYMENT time.
 *
 * ## Why there has to be a second check at all
 *
 * Seats ARE now held before the order: `reserveBookingAndCreateOrder` writes a
 * RESERVED `Booking` under the same `SELECT ... FOR UPDATE` on the Schedule row
 * that this guard takes, so the oversell this file was originally written
 * against — two customers both passing on the last two seats — is prevented at
 * source rather than merely reported here.
 *
 * What remains is everything that can change while the customer sits in the
 * Razorpay modal, which the hold does not cover:
 *
 *   - the hold LAPSES (`holdExpiresAt` passes) and someone else takes the seats
 *     before the payment lands;
 *   - an admin writes an ADMIN_HOLD, or moves bookings onto this sailing;
 *   - an admin sets the schedule BLOCKED or EXCLUSIVE after the order. The
 *     order-time resolver refuses those; without a re-check the paid booking
 *     lands on a closed sailing anyway.
 *
 * So this is no longer the only thing standing between the boat and an
 * oversell. It is the check that the world did not move under a hold.
 *
 * ## Why this reports rather than refuses
 *
 * `payment_capture: 1` means Razorpay has already taken the money by the time
 * `order.paid` arrives. Refusing the booking here would leave a charged customer
 * with no ticket, an Events row retrying to permanent failure, and a refund to
 * issue. Two extra passengers is a phone call; that is a chargeback.
 *
 * So the booking is always written. What this adds is that the anomaly is
 * recorded on the Events row and a human is told, instead of the boat quietly
 * overselling.
 *
 * ## Pure on purpose
 *
 * No database access, so the arithmetic — which is where the subtle mistakes
 * live — is unit-testable without a transaction around it.
 */

export type CapacityAnomaly =
  | "OVERSOLD"
  | "SLOT_NOT_BOOKABLE"
  | "UNPARSEABLE_SEAT_COUNT";

export type ScheduleAssessment = {
  seatsRequested: number;
  seatsAlreadyBooked: number;
  seatsAfter: number;
  maxBoatSeat: number;
  /** 0 when the party fits. */
  overBy: number;
  slotStatus: string;
  anomalies: CapacityAnomaly[];
};

/**
 * Coerce one seat count out of a Razorpay note.
 *
 * Razorpay returns note VALUES AS STRINGS, however they were sent — `"2"`, not
 * 2. The types in `TOrderBooking` say `number` and the test fixtures round-trip
 * the object `getNotes` produced, so numbers stay numbers in the suite and
 * strings arrive in production. Adding those with `+` would give
 * `"2" + "1" = "21"`, and a guard that silently computed a 21-seat party would
 * be worse than no guard at all.
 *
 * Three outcomes, and the distinction between the last two matters:
 *
 *   - a number       -> that many seats
 *   - ABSENT (null/undefined/"") -> 0 seats, legitimately. Notes predating
 *     `babyCount` simply do not carry it, and that is not an anomaly.
 *   - present but not a whole non-negative number -> `null`, which the caller
 *     flags. Reading this as 0 would hide the very oversell the guard exists to
 *     find.
 */
function toSeatCount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

/** Every schedule status other than AVAILABLE is closed to new bookings. */
const BOOKABLE_STATUS = "AVAILABLE";

export function assessScheduleAtPayment(args: {
  adultCount: unknown;
  childCount: unknown;
  babyCount: unknown;
  seatsAlreadyBooked: number;
  maxBoatSeat: number;
  scheduleStatus: string;
}): ScheduleAssessment {
  const anomalies: CapacityAnomaly[] = [];

  const parts = [args.adultCount, args.childCount, args.babyCount].map(
    toSeatCount,
  );
  if (parts.some((p) => p === null)) {
    anomalies.push("UNPARSEABLE_SEAT_COUNT");
  }

  /**
   * All three counts, not just the billable two.
   *
   * `totalBookedSeats` sums the `totalBooking` Prisma extension, which is
   * adults + children + infants, and the order-time gate compares against the
   * same total. Counting only the billable pair here would make the webhook's
   * arithmetic silently disagree with the check it is supposed to be backing up.
   */
  const seatsRequested = parts.reduce<number>((sum, p) => sum + (p ?? 0), 0);
  const seatsAfter = args.seatsAlreadyBooked + seatsRequested;

  // `seatsAfter === maxBoatSeat` is a full boat, not an oversold one.
  const overBy = Math.max(0, seatsAfter - args.maxBoatSeat);
  if (overBy > 0) anomalies.push("OVERSOLD");

  /**
   * Deliberately a superset of the order-time rule, which refuses only BLOCKED
   * and EXCLUSIVE. MAINTENANCE is caught too. Being broader here can only
   * produce more alerts — it never refuses a booking, because nothing in this
   * module refuses anything.
   */
  if (args.scheduleStatus !== BOOKABLE_STATUS) {
    anomalies.push("SLOT_NOT_BOOKABLE");
  }

  return {
    seatsRequested,
    seatsAlreadyBooked: args.seatsAlreadyBooked,
    seatsAfter,
    maxBoatSeat: args.maxBoatSeat,
    overBy,
    slotStatus: args.scheduleStatus,
    anomalies,
  };
}

/**
 * The line written to `Events.description`.
 *
 * The bracketed prefixes are a machine-greppable contract:
 * `WHERE description LIKE '[OVERSOLD]%'` is the ops query for "which sailings
 * are oversold". Nothing else in the codebase reads `description` structurally,
 * so this is free to be a format.
 */
export function describeAssessment(
  assessment: ScheduleAssessment,
  scheduleId: string,
): string {
  const parts: string[] = [];

  if (assessment.anomalies.includes("OVERSOLD")) {
    parts.push(
      `[OVERSOLD] schedule ${scheduleId}: ${assessment.seatsAfter}/${assessment.maxBoatSeat} ` +
        `seats after this booking (+${assessment.overBy})`,
    );
  }

  if (assessment.anomalies.includes("SLOT_NOT_BOOKABLE")) {
    parts.push(
      `[SLOT_NOT_BOOKABLE] schedule ${scheduleId} is ${assessment.slotStatus} at payment time`,
    );
  }

  if (assessment.anomalies.includes("UNPARSEABLE_SEAT_COUNT")) {
    parts.push(
      `[UNPARSEABLE_SEAT_COUNT] schedule ${scheduleId}: one of the seat counts in ` +
        `the Razorpay notes was not a whole number`,
    );
  }

  return parts.join("; ");
}
