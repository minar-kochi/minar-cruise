import { Events } from "@prisma/client";
import { z } from "zod";

export type TOrderEvent<T> = {
  events: Events;
  //type is any because of Razorpay doesn't actually give out types.
  orderBody: T;
};

export type TMode = {
  Mode?: "production" | "development";
};

/**
 * Everything we ask Razorpay to hold on our behalf.
 *
 * Until 2026-08-decouple-slots this was 13-14 keys — packageId, date, slot,
 * headcounts, name, email, userId, title — and the `order.paid` webhook REBUILT
 * the booking from them, re-resolving the schedule by `(day, slot)`. Two things
 * were wrong with that:
 *
 *   1. It could not survive this migration. `(day, slot)` stopped naming one
 *      schedule the moment a date could hold two departures of the same package.
 *   2. It trusted a third party's copy of our data. Razorpay returns note values
 *      as STRINGS ("2", not 2) — `capacity-guard.ts` coerced them for its check
 *      while the write path passed them straight into `booking.create`, so the
 *      guard and the row could disagree about the same order.
 *
 * The booking is now written as RESERVED before the order is created, so the
 * database already holds every field. Notes carry only what is needed to find
 * that row, and the webhook verifies even that against `Booking.razorpayOrderId`
 * and `quotedTotalPaise` before confirming.
 *
 * Two keys, against Razorpay's cap of 15.
 */
export const NOTES_VERSION = 2 as const;

export const razorpayNotesV2Schema = z.object({
  /** Schema version. Absent means a v1 order placed before this shipped. */
  v: z.coerce.number().int().min(2),
  bookingId: z.string().min(1),
});

export type TRazorpayNotesV2 = z.infer<typeof razorpayNotesV2Schema>;

/**
 * The v1 shape, retained ONLY to drain orders created before deploy.
 *
 * `handleOrderPaid` reads this when `notes.v` is absent. The window needs to
 * outlast a Razorpay checkout session (minutes), NOT a booking lead time —
 * nothing persists notes between the order and the payment. Delete this, its
 * branch in handle-order.ts, and the v1 test after one release.
 */
export const razorpayNotesV1Schema = z.object({
  eventType: z.enum(["schedule.existing", "schedule.create"]),
  bookingId: z.string().min(1),
  packageId: z.string().min(1),
  userId: z.string().min(1),
  name: z.string(),
  email: z.string(),
  // Razorpay hands note values back as strings; coerce rather than trust.
  adultCount: z.coerce.number().int().min(0),
  childCount: z.coerce.number().int().min(0),
  babyCount: z.coerce.number().int().min(0),
  scheduleId: z.string().optional(),
  scheduledDate: z.string().optional(),
  date: z.string().optional(),
  bookingLinkId: z.string().optional(),
});

export type TRazorpayNotesV1 = z.infer<typeof razorpayNotesV1Schema>;
