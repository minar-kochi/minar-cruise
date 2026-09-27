/**
 * What we ask Razorpay to hold on our behalf.
 *
 * This file used to assert that thirteen keys survived a rewrite, because
 * `notes` WAS the booking between the customer paying and the row existing — a
 * dropped key was a booking that could not be reconstructed after the money had
 * been taken.
 *
 * 2026-08-decouple-slots inverted that. The booking is written as a RESERVED
 * hold before the order is created, so the database is the record and notes
 * only name the row. The tests are correspondingly inverted: the risk is no
 * longer "a key went missing" but "a key came back", because every field here
 * is a field the webhook might be tempted to trust instead of reading our own
 * row.
 */
import { describe, expect, it } from "vitest";
import { getNotes } from "@/lib/razorpay/getNotes";
import {
  razorpayNotesV1Schema,
  razorpayNotesV2Schema,
} from "@/Types/razorpay/type";

const RAZORPAY_MAX_NOTES = 15;

const notes = getNotes({ bookingId: "bk_1" });

describe("getNotes — the order/webhook contract", () => {
  it("names the booking and nothing else about it", () => {
    expect(notes.bookingId).toBe("bk_1");
    expect(notes.v).toBe(2);
  });

  it("stays inside Razorpay's 15-key cap, with room to spare", () => {
    expect(Object.keys(notes).length).toBeLessThanOrEqual(RAZORPAY_MAX_NOTES);
    // Three: v, bookingId, Mode. The cap used to be the binding constraint —
    // bookingLinkId was the 14th key and had to be spread conditionally to
    // avoid an `undefined` occupying a slot.
    expect(Object.keys(notes).length).toBe(3);
  });

  /**
   * The regression this file exists for.
   *
   * Razorpay hands note values back as STRINGS, and the old webhook passed
   * `adultCount` straight from the payload into `booking.create` while the
   * capacity guard coerced its own copy — so the guard and the row could
   * disagree about the same order. Not carrying the counts is what makes that
   * class of bug unreachable.
   */
  it("carries no customer PII and no headcounts", () => {
    const forbidden = [
      "name",
      "email",
      "adultCount",
      "childCount",
      "babyCount",
      "userId",
      "packageId",
      "packageTitle",
      "scheduleId",
      "scheduledDate",
      "date",
      "ScheduleTime",
      "eventType",
    ];
    const present = Object.keys(notes);
    for (const key of forbidden) {
      expect(present, `notes must not carry "${key}"`).not.toContain(key);
    }
  });

  it("round-trips through the schema the webhook parses it with", () => {
    const parsed = razorpayNotesV2Schema.parse(notes);
    expect(parsed).toEqual({ v: 2, bookingId: "bk_1" });
  });

  /**
   * Razorpay stringifies note values, so the webhook must accept "2" where it
   * wrote 2. `z.coerce` on `v` is what covers that.
   */
  it("parses when Razorpay returns the version as a string", () => {
    expect(razorpayNotesV2Schema.parse({ v: "2", bookingId: "bk_1" })).toEqual({
      v: 2,
      bookingId: "bk_1",
    });
  });

  it("refuses notes with no booking id", () => {
    expect(() => razorpayNotesV2Schema.parse({ v: 2 })).toThrow();
    expect(() =>
      razorpayNotesV2Schema.parse({ v: 2, bookingId: "" }),
    ).toThrow();
  });
});

describe("legacy v1 notes — the deploy-window drain", () => {
  // Delete this block together with legacy-v1-notes.ts, one release after
  // 2026-08-decouple-slots ships.
  const v1 = {
    eventType: "schedule.existing",
    bookingId: "bk_old",
    packageId: "pk_1",
    userId: "u_1",
    name: "Test Customer",
    email: "test@example.com",
    adultCount: "2",
    childCount: "1",
    babyCount: "0",
    scheduleId: "sc_1",
    scheduledDate: "2026-05-22",
  };

  it("is recognised, with its string counts coerced", () => {
    const parsed = razorpayNotesV1Schema.parse(v1);
    expect(parsed.adultCount).toBe(2);
    expect(parsed.childCount).toBe(1);
    expect(parsed.babyCount).toBe(0);
    expect(parsed.bookingId).toBe("bk_old");
  });

  it("is NOT mistaken for the current shape", () => {
    // The version key is the whole discriminator: v1 notes carry no `v`, so
    // the v2 parse must fail and send them down the legacy path.
    expect(razorpayNotesV2Schema.safeParse(v1).success).toBe(false);
  });

  it("does not accept current notes as legacy", () => {
    expect(razorpayNotesV1Schema.safeParse(notes).success).toBe(false);
  });
});
