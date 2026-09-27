import { OrderPaidEventError } from "@/class/razorpay/OrderPaidError";
import { db } from "@/db";
import { getPackageTimeAndDuration } from "@/db/data/dto/package";
import {
  razorpayNotesV1Schema,
  razorpayNotesV2Schema,
} from "@/Types/razorpay/type";
import { Events } from "@prisma/client";
import { RazorpayWebhookEvent } from "./razer-pay.types";
import { confirmPaidBooking } from "./confirm-paid-booking";
import { materialiseLegacyBooking } from "./legacy-v1-notes";

type THandleOrderPaid = {
  event: Events;
  payload: RazorpayWebhookEvent["payload"];
};

/**
 * `order.paid` — find the booking these seats were held for and mark it paid.
 *
 * This used to be a router. It read `notes.eventType`, and on `schedule.create`
 * it looked up `(day, slot)`, created the Schedule if absent, then REWROTE the
 * notes into a `schedule.existing` shape and dispatched again — building a
 * booking out of thirteen fields Razorpay had been holding for us.
 *
 * All of that is gone, for two reasons:
 *
 *   1. `(day, slot)` no longer identifies a schedule. Once a date can hold two
 *      departures of the same package, "find the LUNCH one" has no answer.
 *   2. The booking already exists. It is written as RESERVED before the order
 *      is created, so by the time this runs the database is the record and the
 *      payload is just a claim about which row.
 *
 * The claim is still checked: `notes.bookingId` must name a real booking whose
 * `razorpayOrderId` is the order we were handed and whose `quotedTotalPaise`
 * matches what was captured. Nothing customer-supplied is read from `notes`.
 */
export async function handleOrderPaid({ event, payload }: THandleOrderPaid) {
  const rawNotes = payload.order.entity.notes;
  const orderEntity = payload.order.entity;

  const v2 = razorpayNotesV2Schema.safeParse(rawNotes);

  let bookingId: string;
  if (v2.success) {
    bookingId = v2.data.bookingId;
  } else {
    /**
     * No version key: an order created before this shipped, whose booking was
     * never written. Materialise the row it should have had, then fall through
     * to the same confirm path — so there is one way to confirm a booking, not
     * two. Delete this branch (and legacy-v1-notes.ts) one release after deploy;
     * the window only needs to outlast a checkout session.
     */
    const v1 = razorpayNotesV1Schema.safeParse(rawNotes);
    if (!v1.success) {
      throw new OrderPaidEventError({
        code: "UNKNOWN_NOTES_EVENT",
        fatality: {
          email: true,
          eventId: event.id,
          fatal: true,
          message:
            "order.paid notes matched neither the current nor the legacy shape",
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
    bookingId = await materialiseLegacyBooking({
      notes: v1.data,
      event,
      payload,
    });
  }

  const packageDetail = await getPackageTimeAndDuration(
    (await db.booking.findUnique({
      where: { id: bookingId },
      select: { schedule: { select: { packageId: true } } },
    }))?.schedule.packageId ?? "",
  );

  return confirmPaidBooking({
    bookingId,
    event,
    payload,
    orderEntity,
    packageDetail,
  });
}
