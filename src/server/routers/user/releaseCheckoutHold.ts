import { db } from "@/db";
import { $RazorPay } from "@/lib/helpers/RazorPay";

/**
 * Release a checkout hold the moment the customer closes the Razorpay modal.
 *
 * Without this an abandoned checkout blocked its seats for the full
 * `reservationHoldMinutes` (15 by default): the hold only stopped counting once
 * `holdExpiresAt` passed. On a nearly full sailing that turned one customer
 * changing their mind into a quarter of an hour of "Booking is full" for
 * everybody else.
 *
 * ## What "release" means
 *
 * `holdExpiresAt` is pulled forward to now. The row stays RESERVED — exactly the
 * state a hold that lapsed on its own is in — so `seatConsumingBookingWhere`
 * stops counting it with no new status for anything else to learn, and the
 * `order.paid` webhook still finds the row if money arrives after all. The row
 * is NOT deleted: the Razorpay order behind it still exists, and a payment
 * against it must have a booking to confirm.
 *
 * ## Why Razorpay is asked first
 *
 * `ondismiss` means the modal closed, not that no payment is coming. A customer
 * can approve a UPI collect request on their phone, or be mid-3DS, and still
 * close the window. Releasing then would hand their seats to someone else while
 * their money is in flight, and the late webhook could only flag the result as
 * oversold. So the hold is kept whenever the order has ANY payment that is not
 * `failed` — `created` is a pending UPI/3DS attempt, `authorized`/`captured`
 * mean money moved. When Razorpay cannot be asked, the hold is kept too: the
 * worst case of keeping it is the old behaviour (it lapses on its own).
 *
 * ## Why both ids
 *
 * This is a public procedure. The booking id and the order id are both random
 * and both handed only to the client that made the reservation; requiring the
 * pair to match the row means a guessed or leaked booking id alone cannot
 * release somebody else's seats.
 */

/** Payment states that mean money is, or may be, on its way. */
const IN_FLIGHT_PAYMENT_STATUSES = new Set(["created", "authorized", "captured"]);

export type TReleaseCheckoutHoldResult =
  | { released: true }
  | {
      released: false;
      reason:
        | "NOT_FOUND"
        | "NOT_HELD"
        | "PAYMENT_IN_FLIGHT"
        | "RAZORPAY_UNAVAILABLE";
    };

export async function releaseCheckoutHold({
  bookingId,
  orderId,
}: {
  bookingId: string;
  orderId: string;
}): Promise<TReleaseCheckoutHoldResult> {
  const booking = await db.booking.findFirst({
    where: { id: bookingId, razorpayOrderId: orderId },
    select: { status: true, holdExpiresAt: true },
  });
  if (!booking) return { released: false, reason: "NOT_FOUND" };

  const now = new Date();
  if (
    booking.status !== "RESERVED" ||
    !booking.holdExpiresAt ||
    booking.holdExpiresAt <= now
  ) {
    return { released: false, reason: "NOT_HELD" };
  }

  let failureReason: string | null = null;
  try {
    const payments = await $RazorPay.orders.fetchPayments(orderId);
    const items = payments.items ?? [];
    const inFlight = items.some((p) => IN_FLIGHT_PAYMENT_STATUSES.has(p.status));
    if (inFlight) return { released: false, reason: "PAYMENT_IN_FLIGHT" };

    // Kept for Admin > Leads: "the bank declined their card" is a different
    // phone call from "they changed their mind".
    const lastFailed = items
      .filter((p) => p.status === "failed")
      .sort((a, b) => Number(b.created_at ?? 0) - Number(a.created_at ?? 0))[0];
    failureReason = lastFailed?.error_description?.trim() || null;
  } catch (error) {
    console.error("[releaseCheckoutHold] could not read the order's payments", {
      orderId,
      error,
    });
    return { released: false, reason: "RAZORPAY_UNAVAILABLE" };
  }

  /**
   * Conditional, so it cannot undo a confirmation. `confirmPaidBooking` takes
   * the row lock and flips RESERVED -> CONFIRMED; if it commits first this
   * matches nothing, and if this commits first the webhook still confirms (a
   * late payment is accepted, as for any lapsed hold).
   */
  const { count } = await db.booking.updateMany({
    where: {
      id: bookingId,
      razorpayOrderId: orderId,
      status: "RESERVED",
      holdExpiresAt: { gt: now },
    },
    data: {
      holdExpiresAt: now,
      holdReleasedAt: now,
      checkoutFailureReason: failureReason,
    },
  });

  return count === 1
    ? { released: true }
    : { released: false, reason: "NOT_HELD" };
}
