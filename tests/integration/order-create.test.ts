/**
 * Order creation — the half of the flow that runs BEFORE the customer pays.
 *
 * The public booking flow never writes a `Booking` row. `createRazorPayIntent`
 * only creates a Razorpay order and packs everything needed to reconstruct the
 * booking into that order's `notes`; the rows appear later, inside the
 * `order.paid` webhook. So what is worth asserting here is precisely the two
 * things that cross the boundary: the AMOUNT we ask Razorpay to charge, and the
 * NOTES that are the only description of the booking until the webhook lands.
 *
 * `orders.create` is mocked (tests/setup/mocks.ts) and records its argument.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import {
  addDaysToKey,
  dayKeyOfDateColumn,
  formatDayKey,
  istToday,
} from "@/lib/datetime";
import { resetDb, type Baseline } from "../helpers/db";
import {
  key,
  makeSchedule,
  makeClosure,
  fillSeats,
} from "../helpers/factories";
import { bookingInput, caller } from "../helpers/trpc";
import { razorpayMock } from "../setup/mocks";

const RAZORPAY_MAX_NOTES = 15;

let base: Baseline;
// Far enough out to clear any lead time, and derived from the IST clock rather
// than a literal so the suite does not expire.
const SOON = addDaysToKey(istToday(), 30);

beforeEach(async () => {
  base = await resetDb();
  razorpayMock.reset();
});

describe("amount handed to Razorpay", () => {
  it("is GST-inclusive paise for the seats selected", async () => {
    await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: SOON,
        numOfAdults: 2,
        numOfChildren: 1,
      }),
    );

    // 2 x ₹1000 + 1 x ₹500 = ₹2500 base, +5% GST = ₹2625 => 262500 paise.
    const opts = razorpayMock.lastOrderOptions()!;
    expect(opts.amount).toBe(262_500);
    expect(opts.currency).toBe("INR");
    expect(opts.payment_capture).toBe(1);
  });

  it("charges nothing for babies", async () => {
    await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: SOON,
        numOfAdults: 1,
        numOfChildren: 0,
        numOfBaby: 3,
      }),
    );

    expect(razorpayMock.lastOrderOptions()!.amount).toBe(105_000); // ₹1000 + 5%
  });
});

describe("notes — the contract with the webhook", () => {
  /**
   * INVERTED by 2026-08-decouple-slots, and the inversion is the point.
   *
   * These tests used to pin thirteen note keys, because `notes` WAS the booking
   * between the customer paying and the row existing — the webhook rebuilt it
   * from them. Notes now name a row that already exists, so the risk moved from
   * "a key went missing" to "a key came back": every field here is one the
   * webhook might trust instead of reading our own record.
   */
  it("carries only the version and the booking id", async () => {
    await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await caller.user.createRazorPayIntent(
      bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
    );

    const notes = razorpayMock.lastOrderOptions()!.notes as Record<
      string,
      unknown
    >;

    expect(Object.keys(notes).length).toBeLessThanOrEqual(RAZORPAY_MAX_NOTES);
    expect(Object.entries(notes).filter(([, v]) => v === undefined)).toEqual([]);
    expect(notes.v).toBe(2);
    expect(typeof notes.bookingId).toBe("string");

    // The fields the old webhook resolved the booking from. Razorpay hands note
    // values back as STRINGS, and the write path passed the counts straight
    // into `booking.create` while the capacity guard coerced its own copy — so
    // the guard and the row could disagree about the same order. Not carrying
    // them is what makes that unreachable.
    for (const gone of [
      "eventType",
      "scheduleId",
      "packageId",
      "scheduledDate",
      "date",
      "ScheduleTime",
      "adultCount",
      "childCount",
      "babyCount",
      "name",
      "email",
      "userId",
      "packageTitle",
    ]) {
      expect(Object.keys(notes), `notes must not carry "${gone}"`).not.toContain(
        gone,
      );
    }
  });

  it("names a booking that DOES already exist, held as a reservation", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    const res = await caller.user.createRazorPayIntent(
      bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
    );

    const notes = razorpayMock.lastOrderOptions()!.notes as Record<
      string,
      string
    >;

    /**
     * This asserted `toBeNull()` — the id was minted client-side and no row
     * existed until the webhook. That is exactly what let capacity be decided
     * AFTER the card was charged. The row now exists first, as a RESERVED hold.
     */
    const booking = await db.booking.findUnique({
      where: { id: notes.bookingId },
    });
    expect(booking).not.toBeNull();
    expect(booking!.status).toBe("RESERVED");
    expect(booking!.scheduleId).toBe(schedule.id);
    expect(booking!.holdExpiresAt).toBeInstanceOf(Date);
    expect(booking!.holdExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    // Written back so the webhook can prove the order it is handed is the one
    // these seats were held for.
    expect(booking!.razorpayOrderId).toBe(res.order.id);
    expect(booking!.quotedTotalPaise).toBe(
      razorpayMock.lastOrderOptions()!.amount,
    );
    // No payment yet: that is what `Booking.paymentsId` became nullable for.
    expect(booking!.paymentsId).toBeNull();
  });

  it("opens the sailing itself when the date has none", async () => {
    // No makeSchedule call. The webhook used to create the Schedule on
    // `order.paid`; it is created here instead, inside the reservation
    // transaction, so the overlap constraint gets a say BEFORE money moves.
    await caller.user.createRazorPayIntent(
      bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
    );

    const schedules = await db.schedule.findMany();
    expect(schedules).toHaveLength(1);
    expect(schedules[0].packageId).toBe(base.pkg.id);
    expect(schedules[0].scheduleStatus).toBe("AVAILABLE");

    const notes = razorpayMock.lastOrderOptions()!.notes as Record<
      string,
      string
    >;
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: notes.bookingId },
    });
    expect(booking.scheduleId).toBe(schedules[0].id);
  });
});

describe("seats are held before the customer pays", () => {
  /**
   * INVERTED by 2026-08-decouple-slots. This block read "nothing is written
   * before payment" and asserted zero Booking rows.
   *
   * That was the bug, not the feature: capacity was read here unlocked and only
   * re-checked inside the webhook's FOR UPDATE transaction — i.e. after
   * `payment_capture: 1` had taken the money — so the guard could report an
   * oversell but never prevent one.
   */
  it("writes a RESERVED booking that consumes seats", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: SOON,
        numOfAdults: 2,
      }),
    );

    expect(await db.booking.count()).toBe(1);
    // Still no Payments row — the webhook creates that on order.paid.
    expect(await db.payments.count()).toBe(0);
    expect(await db.schedule.count()).toBe(1);
    expect(await db.user.count()).toBe(1);

    const held = await db.booking.findFirstOrThrow({
      where: { scheduleId: schedule.id },
    });
    expect(held.status).toBe("RESERVED");
  });

  it("refuses a second party that no longer fits behind the hold", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    // Fill the boat to one seat short.
    await fillSeats(schedule.id, base.bookingConfig.maxBoatSeat - 1);

    // First customer takes the last seat and has NOT paid yet.
    await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: SOON,
        numOfAdults: 1,
      }),
    );

    // Second customer must be refused NOW, while refusing is still free.
    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: SOON,
          numOfAdults: 1,
          email: "second@test.invalid",
        }),
      ),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE_CONTENT" });
  });

  it("releases the seats once the hold lapses", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await fillSeats(schedule.id, base.bookingConfig.maxBoatSeat - 1);

    await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: SOON,
        numOfAdults: 1,
      }),
    );

    // Expire the hold by hand. Expiry is evaluated lazily in the seat query
    // rather than by a sweep, so there is no job to wait for — which is the
    // property this asserts.
    await db.booking.updateMany({
      where: { status: "RESERVED" },
      data: { holdExpiresAt: new Date(Date.now() - 60_000) },
    });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: SOON,
          numOfAdults: 1,
          email: "second@test.invalid",
        }),
      ),
    ).resolves.toBeTruthy();
  });
});

describe("capacity", () => {
  it("refuses a party larger than the seats left", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await fillSeats(schedule.id, 148); // 150-seat boat, 2 left

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: SOON,
          numOfAdults: 5,
        }),
      ),
    ).rejects.toThrow();

    expect(razorpayMock.callCount()).toBe(0);
  });

  it("allows a party that exactly fills the boat", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await fillSeats(schedule.id, 148);

    await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: SOON,
        numOfAdults: 2,
      }),
    );

    expect(razorpayMock.callCount()).toBe(1);
  });

  /**
   * The message used to be built from `exceededSeatCount` — the OVERFLOW — so
   * with 2 seats left and a party of 5 the customer was told "we only have 3
   * seats left". Both wrong and, worse, LARGER than the truth: a customer acting
   * on it would retry with 3 and be refused again.
   */
  it("reports the seats remaining, not the overflow", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await fillSeats(schedule.id, 148); // 2 seats remain

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: SOON,
          numOfAdults: 5,
        }),
      ),
    ).rejects.toThrow("Booking is almost full, We only have 2 seats left");
  });

  it("says 'seat' rather than 'seats' when exactly one is left", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await fillSeats(schedule.id, 149);

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: SOON,
          numOfAdults: 3,
        }),
      ),
    ).rejects.toThrow("Booking is almost full, We only have 1 seat left");
  });

  it("says 'Booking is full' when there are no seats at all", async () => {
    const schedule = await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await fillSeats(schedule.id, 150);

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON, numOfAdults: 1 }),
      ),
    ).rejects.toThrow("Booking is full");
  });
});

describe("gates before an order is created", () => {
  it("refuses an enquiry-only package", async () => {
    await db.package.update({
      where: { id: base.pkg.id },
      data: { isBookableOnline: false },
    });
    await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
      ),
    ).rejects.toThrow(/enquiry only/i);
    expect(razorpayMock.callCount()).toBe(0);
  });

  /**
   * A closure, not a "blocked slot".
   *
   * `makeSchedule({ scheduleStatus: "BLOCKED" })` cannot express this any more:
   * `Schedule_closure_has_no_package` refuses a closure carrying a package, and
   * a closure is boat-wide by definition. `makeClosure` writes the shape the
   * admin "close this day" button produces.
   */
  it("refuses to sell into a closed day", async () => {
    await makeClosure({ day: SOON });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
      ),
    ).rejects.toThrow();
    expect(razorpayMock.callCount()).toBe(0);
  });

  it("refuses to sell into a closed window covering the departure", async () => {
    // The baseline package departs 09:00 IST for 240 minutes.
    await makeClosure({ day: SOON, startMinutes: 8 * 60, endMinutes: 14 * 60 });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
      ),
    ).rejects.toThrow();
    expect(razorpayMock.callCount()).toBe(0);
  });

  it("sells normally when the closure does not cover the departure", async () => {
    // Closed in the evening; the 09:00 departure is unaffected.
    await makeClosure({ day: SOON, startMinutes: 18 * 60, endMinutes: 22 * 60 });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
      ),
    ).resolves.toBeTruthy();
  });

  it("refuses a party of zero billable seats", async () => {
    await makeSchedule({
      day: SOON,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: SOON,
          numOfAdults: 0,
          numOfChildren: 0,
          numOfBaby: 2,
        }),
      ),
    ).rejects.toThrow();
    expect(razorpayMock.callCount()).toBe(0);
  });

  it("refuses an unknown package", async () => {
    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: "pk_does_not_exist", selectedScheduleDate: SOON }),
      ),
    ).rejects.toThrow();
    expect(razorpayMock.callCount()).toBe(0);
  });

  it("refuses a malformed date", async () => {
    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: "16/08/2026" }),
      ),
    ).rejects.toThrow();
    expect(razorpayMock.callCount()).toBe(0);
  });
});

describe("the schedule/date mismatch guard", () => {
  /**
   * Customers have previously been charged for a schedule days away from the one
   * they picked. `schedule.id` is what gets frozen into the notes and nothing
   * downstream re-checks the date, so this comparison is the last place it can
   * be caught while the customer can still be told.
   */
  it("does not resolve one date's booking onto another date's schedule", async () => {
    const other = addDaysToKey(SOON, 1);
    await makeSchedule({
      day: other,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    // SOON itself has no schedule, so this must open a new one for SOON rather
    // than reach for the neighbouring day's row.
    await caller.user.createRazorPayIntent(
      bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
    );

    const notes = razorpayMock.lastOrderOptions()!.notes as Record<string, unknown>;
    // `notes.eventType` is gone — notes name a row rather than describing one.
    // The booking itself is the assertion now.
    const created = await db.booking.findUniqueOrThrow({
      where: { id: (notes as Record<string, string>).bookingId },
      include: { schedule: true },
    });
    expect(dayKeyOfDateColumn(created.schedule.day)).toBe(SOON);
    // And emphatically NOT the neighbouring day's row.
    expect(await db.schedule.count()).toBe(2);
  });
});

describe("day-boundary bookings", () => {
  /**
   * A 00:30 IST departure is 19:00Z on the PREVIOUS UTC day. Everything from the
   * resolver to the CHECK constraint has to agree that the sailing belongs to
   * the IST day the customer picked.
   */
  it("prices and resolves a just-after-IST-midnight sailing", async () => {
    const midnightPkg = await db.package.update({
      where: { id: base.pkg.id },
      data: { startMinutesIst: 30, duration: 120 }, // 00:30 -> 02:30 IST
    });

    const schedule = await makeSchedule({
      day: SOON,
      packageId: midnightPkg.id,
      packageStartMinutesIst: midnightPkg.startMinutesIst,
      packageDurationMinutes: midnightPkg.duration,
    });

    // The instant is on the previous UTC day...
    expect(schedule.startsAt!.toISOString()).toContain(
      addDaysToKey(key(SOON), -1),
    );

    await caller.user.createRazorPayIntent(
      bookingInput({ packageId: midnightPkg.id, selectedScheduleDate: SOON }),
    );

    // ...but the booking is still for the IST day the customer chose.
    const notes = razorpayMock.lastOrderOptions()!.notes as Record<string, unknown>;
    const booked = await db.booking.findUniqueOrThrow({
      where: { id: (notes as Record<string, string>).bookingId },
      include: { schedule: true },
    });
    expect(booked.schedule.id).toBe(schedule.id);
    // `scheduledDate` and `scheduleId` were notes keys until
    // 2026-08-decouple-slots. The booking row above is what carries them now.
  });
});

describe("overlap, refused before any money moves", () => {
  /**
   * The create-schedule path is the only one that opens a NEW sailing, and it
   * does so from inside the webhook — where an overlap can only be alerted on,
   * never refused, because `order.paid` means the card is already charged.
   *
   * At intent time nothing has been charged, so a clash can simply be refused.
   * That is the difference between "two boats double-booked and an email an
   * admin may not read today" and "the customer picks another date".
   *
   * The baseline package sails 09:00 for 240 minutes (09:00–13:00 IST).
   */
  async function occupyTheBoat(overrideStartMinutes: number, overrideEndMinutes: number) {
    const other = await db.package.create({
      data: {
        title: "Occupying Package",
        slug: `occupying-${overrideStartMinutes}`,
        adultPrice: 100_000,
        childPrice: 50_000,
        duration: overrideEndMinutes - overrideStartMinutes,
        startMinutesIst: overrideStartMinutes,
        packageCategory: "LUNCH",
        description: "Occupies the boat so the overlap check has something to hit.",
        amenitiesId: base.amenities.id,
        foodMenuId: base.food.id,
        isBookableOnline: true,
      },
    });

    return makeSchedule({
      day: SOON,
      packageId: other.id,
      packageStartMinutesIst: overrideStartMinutes,
      packageDurationMinutes: overrideEndMinutes - overrideStartMinutes,
    });
  }

  it("refuses a booking whose new sailing would collide with an existing one", async () => {
    // 11:00–13:00 LUNCH against the baseline's 09:00–13:00 BREAKFAST.
    await occupyTheBoat(660, 780);

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
      ),
    ).rejects.toThrow(/not available on the date you selected/i);

    // The point of doing this at intent time: nothing reached Razorpay.
    expect(razorpayMock.callCount()).toBe(0);
  });

  it("does not name the other package to the customer", async () => {
    // Which package holds the boat is an internal detail, and naming it invites
    // "well can I book that one then".
    await occupyTheBoat(660, 780);

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
      ),
    ).rejects.not.toThrow(/Occupying Package/);
  });

  it("allows a back-to-back sailing, which is how the schedule is actually run", async () => {
    // 13:00–15:00 begins exactly when the baseline's 09:00–13:00 ends. Touching
    // endpoints are not an overlap.
    await occupyTheBoat(780, 900);

    await caller.user.createRazorPayIntent(
      bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
    );

    expect(razorpayMock.callCount()).toBe(1);
  });

  it("leaves a clear date alone", async () => {
    await caller.user.createRazorPayIntent(
      bookingInput({ packageId: base.pkg.id, selectedScheduleDate: SOON }),
    );
    expect(razorpayMock.callCount()).toBe(1);
  });
});
