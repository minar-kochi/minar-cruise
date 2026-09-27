/**
 * Reserve -> pay -> webhook, as one call.
 *
 * This is the seam the whole suite exists for, and 2026-08-decouple-slots moved
 * where it sits. The public flow used to write NOTHING when the customer
 * submitted the form: a cuid was minted, the intended booking was stuffed into
 * the Razorpay `notes`, and the rows appeared later when `order.paid` arrived.
 * Now `reserveBookingAndCreateOrder` writes a RESERVED `Booking` (and, on a date
 * with no sailing yet, the `Schedule`) BEFORE the order is created, and the
 * webhook only flips that row to CONFIRMED.
 *
 * So the interesting failures moved too. They used to live in whether the notes
 * one side wrote were the notes the other side could read; they now live in
 * whether the row one side wrote is the row the other side finds — and whether
 * the webhook checks that at all.
 *
 * Three things are therefore taken off the RECORDED `orders.create` call and the
 * procedure's own return value rather than rebuilt here, so nothing can agree
 * with production by coincidence:
 *
 *   - `notes`  — what the procedure actually handed Razorpay.
 *   - `amount` — the paise it actually asked for.
 *   - `orderId` — the id Razorpay handed back, which the procedure writes to
 *     `Booking.razorpayOrderId`. `confirmPaidBooking` refuses the delivery when
 *     the order being paid is not that one, so a fixture that minted its own
 *     order id would test nothing but the refusal.
 *
 * Every one of those can be overridden on delivery, which is how a test says
 * "Razorpay sent us something that disagrees with what we wrote".
 */
import { razorpayMock } from "../setup/mocks";
import { bookingInput, caller } from "./trpc";
import { newEventId, orderPaidEvent } from "../fixtures/razorpay";
import { postWebhook, type WebhookResult } from "./webhook";
import type { TOnlineBookingFormValidator } from "@/lib/validators/onlineBookingValidator";

export type TBookingInput = Partial<TOnlineBookingFormValidator> & {
  packageId: string;
  selectedScheduleDate: string;
};

/** A held booking: seats are taken, no money has moved yet. */
export type Reservation = {
  /** The notes the tRPC procedure handed Razorpay. Two keys plus `Mode`. */
  notes: Record<string, unknown>;
  /** Paise, GST-inclusive. Also what lands in `Booking.quotedTotalPaise`. */
  amount: number;
  /** Razorpay's order id, mirrored into `Booking.razorpayOrderId`. */
  orderId: string;
  /** The RESERVED row that already exists at this point. */
  bookingId: string;
  /** Resolved or created by the reservation, never by the webhook. */
  scheduleId: string;
};

export type PaidFlow = Reservation & {
  eventId: string;
  event: ReturnType<typeof orderPaidEvent>;
  result: WebhookResult;
};

/**
 * Hold seats and create the order, without delivering a webhook.
 *
 * The state a customer is in while the Razorpay modal is open — which is the
 * window every "an admin changed something mid-checkout" test needs.
 */
export async function reserveOrder(input: TBookingInput): Promise<Reservation> {
  const intent = await caller.user.createRazorPayIntent(bookingInput(input));

  const options = razorpayMock.lastOrderOptions();
  if (!options) throw new Error("createRazorPayIntent did not create an order");

  return {
    notes: options.notes as Record<string, unknown>,
    amount: options.amount,
    orderId: intent.order.id,
    bookingId: intent.bookingId,
    scheduleId: intent.scheduleId,
  };
}

/** Deliver a signed `order.paid` for a reservation. */
export async function deliverOrderPaid(
  reservation: Reservation,
  opts: {
    eventId?: string;
    /** Defaults to the order the seats were actually held against. */
    orderId?: string;
    /** Paise. Defaults to the amount the order was created for. */
    amountPaid?: number;
    /** Defaults to the notes the procedure handed Razorpay. */
    notes?: Record<string, unknown>;
  } = {},
): Promise<PaidFlow> {
  const eventId = opts.eventId ?? newEventId();
  const event = orderPaidEvent({
    notes: opts.notes ?? reservation.notes,
    amountPaid: opts.amountPaid ?? reservation.amount,
    orderId: opts.orderId ?? reservation.orderId,
  });
  const result = await postWebhook(event, { eventId });

  return { ...reservation, eventId, event, result };
}

/** Reserve for `input`, then deliver a signed `order.paid` for it. */
export async function payFor(
  input: TBookingInput,
  opts: Parameters<typeof deliverOrderPaid>[1] = {},
): Promise<PaidFlow> {
  return deliverOrderPaid(await reserveOrder(input), opts);
}

/** Re-deliver an event that was already sent — same body, same id. */
export function redeliver(flow: PaidFlow): Promise<WebhookResult> {
  return postWebhook(flow.event, { eventId: flow.eventId });
}
