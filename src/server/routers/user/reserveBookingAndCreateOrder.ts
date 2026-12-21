import { createId } from "@paralleldrive/cuid2";
import { db } from "@/db";
import { CreateUser } from "@/db/data/creator/user";
import { TFindPackageByIdExcludingCustomAndExclusive } from "@/db/data/dto/package";
import { $RazorPay } from "@/lib/helpers/RazorPay";
import { calculateGSTPaise } from "@/lib/helpers/gst";
import { getTaxConfig } from "@/lib/helpers/getTaxConfig";
import { getBookingConfig } from "@/lib/helpers/config/getBookingConfig";
import { resolvePackageBookingRule } from "@/lib/config/bookingConfig.types";
import { getNotes } from "@/lib/razorpay/getNotes";
import { TOnlineBookingFormValidator } from "@/lib/validators/onlineBookingValidator";
import { SEAT_CONSUMING_SQL } from "@/lib/helpers/seatConsumption";
import { formatScheduleConflictMessage } from "@/lib/helpers/scheduleOverlap";
import { findOverlappingSchedule } from "@/db/data/dto/schedule/overlap";
import { TResolveSailingResult } from "@/lib/helpers/resolveSailingForBooking";
import { scheduleWriteErrorMessage } from "@/lib/helpers/PrismaErrorHandler";
import {
  dayKeyToDateColumn,
  istDayKeyOf,
  isWithinBookingWindow,
} from "@/lib/datetime";

type RazorpayOrder = { id: string } & Record<string, unknown>;
import { TRPCError } from "@trpc/server";

/**
 * Reserve seats, then create the Razorpay order.
 *
 * Replaces `CreateBookingForExistingSchedule` and
 * `CreateBookingForCreateSchedule`, which were two near-duplicate 260-line
 * functions differing mainly in whether a Schedule row existed yet. That split
 * is what let the lead-time gate exist on one path and not the other for as
 * long as it did.
 *
 * ## Why the booking is written BEFORE the order
 *
 * Previously nothing was persisted here: a cuid was minted, stuffed into the
 * Razorpay notes, and the `order.paid` webhook rebuilt the booking from them.
 * Two consequences, both fixed by writing first:
 *
 *   1. SEATS WERE NOT HELD. Capacity was read here, unlocked, and only
 *      re-checked inside the webhook's `FOR UPDATE` transaction — i.e. AFTER
 *      `payment_capture: 1` had taken the money. The guard could therefore only
 *      report an oversell, never prevent one. Reserving under the same lock
 *      moves that decision to the one moment when refusing is still free.
 *   2. THE PAYLOAD WAS THE RECORD. Everything about the booking lived only in
 *      Razorpay's copy of it until the webhook arrived.
 *
 * The hold is released lazily — `seatConsumingBookingWhere` stops counting a
 * RESERVED row once `holdExpiresAt` passes — so an abandoned checkout frees its
 * seats with no sweep to fall behind. Closing the Razorpay modal releases it
 * early, through `user.releaseCheckoutHold`; the lapse is the fallback for a
 * customer who closes the tab instead.
 */

/**
 * Supplied only by admin-generated booking links. When present, the fare comes
 * from the link's price snapshot instead of the live package, and
 * `amountPaise` is charged now (which is half the total for a 50% advance).
 */
export type TPricingOverride = {
  amountPaise: number;
};

export async function reserveBookingAndCreateOrder({
  input: {
    email,
    name,
    numOfAdults,
    numOfBaby,
    numOfChildren,
    phone,
    selectedScheduleDate,
  },
  resolved,
  pricingOverride,
  skipMinimumCountCheck = false,
}: {
  input: TOnlineBookingFormValidator;
  resolved: TResolveSailingResult;
  pricingOverride?: TPricingOverride;
  skipMinimumCountCheck?: boolean;
}) {
  const { packageIdExists, instants } = resolved;
  const isNewSchedule = resolved.decider === "schedule.create";

  const totalBillableCount = numOfAdults + numOfChildren;
  const totalSeatsSelected = numOfAdults + numOfChildren + numOfBaby;

  if (!totalBillableCount) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Total Count should be more than one",
    });
  }

  const cfg = await getBookingConfig();
  const bookingRule = resolvePackageBookingRule(packageIdExists, cfg);

  /**
   * The lead-time gate, now on ONE path for both deciders.
   *
   * `instants.startsAt` comes from the resolver: the stored instant when the
   * sailing exists, and the package's derived departure when it does not. That
   * distinction mattered when the two branches computed it separately — the
   * existing-schedule path had to read the row so a per-schedule time override
   * was respected, and re-deriving would have gated against a departure nobody
   * was sailing. Resolving it once upstream keeps that property without the
   * duplication.
   */
  if (
    !isWithinBookingWindow({
      departsAt: instants.startsAt,
      minLeadTimeHours: bookingRule.minLeadTimeHours,
    })
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Could not complete booking as it is too late for selected date, please select a different package or date",
    });
  }

  // Opening a brand-new sailing for a handful of guests is not worth a crew.
  // `null` means no minimum; 0 in the column encodes that (see
  // resolvePackageBookingRule).
  if (
    isNewSchedule &&
    !skipMinimumCountCheck &&
    bookingRule.minNewBookingCount !== null &&
    totalBillableCount < bookingRule.minNewBookingCount
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Count Should of minimum ${bookingRule.minNewBookingCount}, for a new created schedule`,
    });
  }

  if (totalSeatsSelected > bookingRule.maxBoatSeat) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: `We can only seat ${bookingRule.maxBoatSeat} guests, please reduce the number of seats`,
    });
  }

  /**
   * Booking links carry their own already-computed amount (from the price
   * snapshot taken when the admin generated the link), so the customer is
   * never quoted a different figure to the one agreed on the phone.
   */
  let grandTotal: number;
  if (pricingOverride) {
    grandTotal = pricingOverride.amountPaise;
  } else {
    const baseTotal =
      packageIdExists.adultPrice * numOfAdults +
      packageIdExists.childPrice * numOfChildren;
    const taxConfig = await getTaxConfig();
    grandTotal = calculateGSTPaise(baseTotal, taxConfig.gstRate).totalAmountPaise;
  }

  if (grandTotal <= 0) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "We couldn't fetch the details for the pricing..",
    });
  }

  const user = await CreateUser({ email, name, phone });
  if (!user?.id) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Failed to add in user Details, Please try again",
    });
  }

  // App-level overlap check before the transaction, purely for the message: the
  // EXCLUDE constraint below is what actually enforces it, but it surfaces as a
  // bare 23P01 that names nothing.
  if (isNewSchedule) {
    const clash = await findOverlappingSchedule({
      startsAt: instants.startsAt,
      endsAt: instants.endsAt,
    });
    if (clash) {
      throw new TRPCError({
        code: "CONFLICT",
        message: formatScheduleConflictMessage(clash),
      });
    }
  }

  const bookingId = createId();
  const holdExpiresAt = new Date(
    Date.now() + cfg.reservationHoldMinutes * 60_000,
  );

  let scheduleId: string;
  try {
    scheduleId = await db.$transaction(async (tx) => {
      let sid: string;

      if (isNewSchedule) {
        const created = await tx.schedule.create({
          data: {
            day: dayColumnForInstant(instants.startsAt),
            startsAt: instants.startsAt,
            endsAt: instants.endsAt,
            packageId: packageIdExists.id,
            scheduleStatus: "AVAILABLE",
            isTimeOverridden: false,
          },
          select: { id: true },
        });
        sid = created.id;
      } else {
        sid = resolved.schedule!.id;

        /**
         * Serialise concurrent reservations on the same sailing.
         *
         * Prisma cannot express FOR UPDATE, so this is raw. The second
         * reservation blocks here until the first commits, and its SUM below
         * then sees the first booking — which is what makes the capacity check
         * a real gate rather than two racing reads. Interactive transactions
         * are READ COMMITTED; do NOT raise the isolation level, or this becomes
         * a serialization failure instead of a wait.
         *
         * FOR UPDATE rather than FOR NO KEY UPDATE so it also conflicts with the
         * FOR KEY SHARE that inserting a Booking takes on its referenced
         * Schedule.
         */
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Schedule" WHERE "id" = ${sid} FOR UPDATE`;
        if (!locked.length) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "That sailing is no longer available, please pick your date again.",
          });
        }
      }

      // ::int is load-bearing: SUM(int) is bigint, which Prisma hands back as a
      // JS BigInt, and BigInt + number throws.
      const counted = await tx.$queryRaw<{ seats: number }[]>`
        SELECT COALESCE(SUM("numOfAdults" + "numOfChildren" + "numOfBaby"), 0)::int AS seats
          FROM "Booking"
         WHERE "scheduleId" = ${sid}
           AND ${SEAT_CONSUMING_SQL}`;
      const taken = counted[0]?.seats ?? 0;
      const remainingSeats = bookingRule.maxBoatSeat - taken;

      if (totalSeatsSelected > remainingSeats) {
        /**
         * `remainingSeats`, NOT the overflow. This once read
         * `totalSeatsSelected - remainingSeats`, so a party of 5 against 2 free
         * seats was told "we only have 3 seats left" — wrong, and larger than
         * the truth, so a customer who trusted it and retried with 3 was
         * refused again.
         */
        const seatsLeft = Math.max(0, remainingSeats);
        throw new TRPCError({
          code: "UNPROCESSABLE_CONTENT",
          message:
            seatsLeft > 0
              ? `Booking is almost full, We only have ${seatsLeft} ${seatsLeft === 1 ? "seat" : "seats"} left`
              : "Booking is full",
        });
      }

      await tx.booking.create({
        data: {
          id: bookingId,
          status: "RESERVED",
          holdExpiresAt,
          quotedTotalPaise: grandTotal,
          numOfAdults,
          numOfChildren,
          numOfBaby,
          description: "Online Payment",
          schedule: { connect: { id: sid } },
          user: { connect: { id: user.id } },
        },
      });

      return sid;
    });
  } catch (error) {
    if (error instanceof TRPCError) throw error;

    /**
     * The constraint race, mapped through the shared reader.
     *
     * Reachable only when another writer won between our `findOverlappingSchedule`
     * check and this insert. Deliberately NOT narrowed to
     * `PrismaClientKnownRequestError`: a 23P01 has no Prisma mapping and arrives
     * as `PrismaClientUnknownRequestError` with no `.code`, so an instanceof
     * test on the Known class misses every one and the customer gets
     * "Something went wrong" for a situation they can act on.
     */
    const readable = scheduleWriteErrorMessage(error);
    if (readable) {
      throw new TRPCError({ code: "CONFLICT", message: readable });
    }
    console.error("[reserveBooking] transaction failed", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Could not hold your seats, please try again.",
    });
  }

  const notes = getNotes({ bookingId });

  try {
    /**
     * `payment_capture: 1` and the cast are both inherited from the call this
     * replaces, and both are deliberate. Razorpay's REST API takes 0/1 while
     * its TypeScript types declare a boolean, and `orders.create` is typed
     * `Promise<T> & void` for an optional callback overload it never uses here,
     * which stops `await` from unwrapping it. Sending a boolean would change
     * what goes on the wire, so the types yield rather than the request.
     */
    const options = {
      amount: grandTotal,
      currency: "INR",
      payment_capture: 1,
      notes,
    };
    const order = (await $RazorPay.orders.create(
      options as never,
    )) as unknown as RazorpayOrder;

    /**
     * Written back so the webhook can prove the order it was handed is the one
     * these seats were held for. Without it, `notes.bookingId` alone would be
     * an unverified claim.
     *
     * This used to ALSO connect the `BookingLink` relation when the reservation
     * came from a payment link. It must not: that relation's foreign key is
     * `BookingLink.bookingId`, which the schema reserves for the order.paid
     * webhook and which `assertLinkUsable` reads as "this link has been paid
     * for". Setting it here meant a customer who opened the Razorpay modal and
     * closed it could never use the link again — /book/<token> itself answered
     * "This booking has already been paid for", and the seats came back when
     * the hold lapsed but the link did not.
     *
     * The link -> reservation association now lives on
     * `BookingLink.reservedBookingId`, written by `user/bookingLink.createOrder`
     * beside the order id and the quote it belongs with, and read back by
     * `confirmPaidBooking`. One writer, one meaning per column.
     */
    await db.booking.update({
      where: { id: bookingId },
      data: { razorpayOrderId: order.id },
    });

    return {
      message: "success",
      order,
      phone: user.contact,
      email: user.email,
      bookingId,
      scheduleId,
    };
  } catch (error) {
    // Razorpay never took the order, so the hold is meaningless. Release it now
    // rather than leaving the boat blocked for the whole hold window.
    await releaseReservation({ bookingId, scheduleId, createdSchedule: isNewSchedule });
    console.error("[reserveBooking] razorpay order failed", error);
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        "Failed to create Order from Razorpay Please Contact Us for booking",
    });
  }
}

/**
 * `Schedule.day` must agree with `startsAt` in IST — `Schedule_day_matches_startsAt`
 * rejects the row otherwise. Deriving the column from the instant, rather than
 * from the customer's input string, is what guarantees they agree.
 */
function dayColumnForInstant(startsAt: Date): Date {
  return dayKeyToDateColumn(istDayKeyOf(startsAt));
}

/** Undo a hold that never became an order. Best-effort; never throws. */
async function releaseReservation({
  bookingId,
  scheduleId,
  createdSchedule,
}: {
  bookingId: string;
  scheduleId: string;
  createdSchedule: boolean;
}) {
  try {
    await db.booking.delete({ where: { id: bookingId } });
    if (createdSchedule) {
      // Only if it is still empty — another customer may have reserved on the
      // sailing we opened while this order was failing.
      const remaining = await db.booking.count({ where: { scheduleId } });
      if (remaining === 0) {
        await db.schedule.delete({ where: { id: scheduleId } });
      }
    }
  } catch (e) {
    console.error("[reserveBooking] failed to release reservation", e);
  }
}
