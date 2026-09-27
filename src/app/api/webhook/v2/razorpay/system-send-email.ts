import { $Enums } from "@prisma/client";
import { PaymentEntity } from "./razer-pay-order-paid.types";

export type SCHEDULE_TIME_NOT_FOUND_PAYLOAD = {
  scheduleTime: $Enums.PACKAGE_CATEGORY | string; // its a string
  packageTitle: string;
  date: string;
  adultCount: string;
  babyCount: string;
  childCount: string;
  email: string;
  name: string;
  contact: string;
  RazerPayEventId: string;
  eventId: string;
};

export type UNKNOWN_NOTES_EVENT = {
  eventId: string;
  eventFailedCount: string | number;
  paymentEntity: PaymentEntity;
};

type TReceiver = "system" | "dev" | "admin" | "booking";

export type SCHEDULE_NOT_FOUND_EMAIL = {
  type: "SCHEDULE_TIME_NOT_FOUND";
  receiver: TReceiver[];
  payload: SCHEDULE_TIME_NOT_FOUND_PAYLOAD;
};
export type SCHEDULE_PACKAGE_CONFLICTS_EMAIL = {
  type: "SCHEDULE_PACKAGE_CONFLICTS";
  receiver: TReceiver[];
  payload: SCHEDULE_TIME_NOT_FOUND_PAYLOAD & {
    conflictedPackageTitle: string;
  };
};

/**
 * Reshaped by 2026-08-decouple-slots.
 *
 * Carried the whole booking (name, email, headcounts, slot, package title)
 * because the webhook had those in hand — it was building the booking out of
 * the Razorpay notes. It now confirms a booking that already exists, so at the
 * point of failure the honest thing it knows is WHICH booking and WHICH
 * delivery. An admin can open the row; they could not open a slot name.
 */
export type FAILED_TO_CREATE_BOOKING_PAYLOAD = {
  bookingId: string;
  eventId: string;
  RazerPayEventId: string;
  eventFailedCount: string | number;
  paymentEntity: PaymentEntity;
};

export type FAILED_TO_CREATE_BOOKING_EMAIL = {
  type: "FAILED_TO_CREATE_BOOKING";
  receiver: TReceiver[];
  payload: FAILED_TO_CREATE_BOOKING_PAYLOAD;
};

export type UNKNOWN_NOTES_EVENT_EMAIL = {
  type: "UNKNOWN_NOTES_EVENT";
  receiver: TReceiver[];
  payload: UNKNOWN_NOTES_EVENT;
};

/**
 * SCHEDULE_NOT_FOUND_EMAIL and SCHEDULE_PACKAGE_CONFLICTS_EMAIL were dropped by
 * 2026-08-decouple-slots. Both were raised only by the webhook's
 * `schedule.create` branch — "no schedule for this (day, slot)" and "that slot
 * belongs to another package" — and both questions are asked BEFORE payment
 * now, by resolveSailingForBooking, where they are answerable to the customer
 * rather than reportable to an inbox after the card is charged.
 */
export type TEmail = UNKNOWN_NOTES_EVENT_EMAIL | FAILED_TO_CREATE_BOOKING_EMAIL;
