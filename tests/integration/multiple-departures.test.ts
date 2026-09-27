/**
 * The feature 2026-08-decouple-slots exists for.
 *
 * Before it, `@@unique([day, schedulePackage])` allowed exactly one Schedule
 * per (IST day, slot) — five per day, ever — so an evening cruise at 15:30 and
 * another at 17:30 on the same date were not representable. Not hard: the
 * database refused the second row.
 *
 * Every test here would have been impossible to write against that schema.
 * They are grouped by the question each answers:
 *
 *   1. can two departures of one package coexist on a date?
 *   2. which one does a customer get, and how do they choose?
 *   3. do the two hold seats independently?
 *   4. does a closure still stop everything it covers?
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted above the `caller` import, so the stub is in place before appRouter is
// constructed. AdminProcedure runs `isAdmin`, which calls the real NextAuth
// `auth()`; there is no session in a test process, so every admin procedure
// below would throw before reaching the code under test.
vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { db } from "@/db";
import { caller } from "../helpers/trpc";
import { bookingInput } from "../helpers/trpc";
import { resetDb, type Baseline } from "../helpers/db";
import { key, makeSchedule, makeClosure, fillSeats } from "../helpers/factories";
import { dayKeyToDateColumn, formatIstRange, istDayKeyOf } from "@/lib/datetime";
import type { ScheduleConflictError } from "@/Types/Schedule/ScheduleConflictError";

/** Far enough out to clear every lead-time gate. */
const DAY = key("2026-12-10");

/** Minutes from IST midnight — the wire format the dashboard sends. */
const at = (hour: number, minute = 0) => hour * 60 + minute;

let base: Baseline;

beforeEach(async () => {
  // The baseline package departs 09:00 IST for 240 minutes.
  base = await resetDb();
});

/** Parses the JSON envelope the public booking pages read. */
function conflictOf(error: unknown): ScheduleConflictError {
  const message = (error as { message: string }).message;
  return JSON.parse(message) as ScheduleConflictError;
}

describe("two departures of one package on one date", () => {
  it("both store, and are told apart by their window", async () => {
    const early = await caller.admin.schedule.createNewSchedule({
      packageId: base.pkg.id,
      ScheduleDate: DAY,
      overrideStartMinutes: at(15, 30),
      overrideEndMinutes: at(16, 30),
    });
    const late = await caller.admin.schedule.createNewSchedule({
      packageId: base.pkg.id,
      ScheduleDate: DAY,
      overrideStartMinutes: at(17, 30),
      overrideEndMinutes: at(18, 30),
    });

    expect(early.id).not.toBe(late.id);

    const rows = await db.schedule.findMany({
      where: { day: dayKeyToDateColumn(DAY), packageId: base.pkg.id },
      orderBy: { startsAt: "asc" },
    });

    expect(rows).toHaveLength(2);
    expect(rows.map((r) => formatIstRange(r.startsAt, r.endsAt))).toEqual([
      "3:30 PM – 4:30 PM",
      "5:30 PM – 6:30 PM",
    ]);
    // Both on the date the admin picked — the CHECK that ties `day` to
    // `startsAt` is what makes that structural rather than hopeful.
    expect(rows.map((r) => istDayKeyOf(r.startsAt!))).toEqual([DAY, DAY]);
  });

  it("still refuses a third that overlaps either", async () => {
    await caller.admin.schedule.createNewSchedule({
      packageId: base.pkg.id,
      ScheduleDate: DAY,
      overrideStartMinutes: at(15, 30),
      overrideEndMinutes: at(16, 30),
    });

    await expect(
      caller.admin.schedule.createNewSchedule({
        packageId: base.pkg.id,
        ScheduleDate: DAY,
        overrideStartMinutes: at(16),
        overrideEndMinutes: at(17),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("which departure a customer gets", () => {
  it("defaults to the package's own window when it is free", async () => {
    // 09:00–13:00, the package default. Plus an unrelated evening sailing.
    const morning = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
      overrideStartMinutes: at(17, 30),
      overrideEndMinutes: at(18, 30),
    });

    const res = await caller.user.createRazorPayIntent(
      bookingInput({ packageId: base.pkg.id, selectedScheduleDate: DAY }),
    );

    // The default, not "the oldest row" and not "whichever Postgres returned
    // first" — which is what the old `findFirst` + `orderBy(createdAt)` gave.
    expect(res.scheduleId).toBe(morning.id);
  });

  it("honours an explicit scheduleId — the 17:30 one, not the 09:00 one", async () => {
    await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    const evening = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
      overrideStartMinutes: at(17, 30),
      overrideEndMinutes: at(18, 30),
    });

    const res = await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: DAY,
        scheduleId: evening.id,
      }),
    );

    expect(res.scheduleId).toBe(evening.id);

    const booking = await db.booking.findFirstOrThrow({
      where: { razorpayOrderId: res.order.id },
    });
    expect(booking.scheduleId).toBe(evening.id);
  });

  /**
   * The id is AUTHORITATIVE now, where it used to be an advisory hint the
   * resolver ignored. That hint was ignored for a real reason — a stale id
   * could silently attach a booking to another DAY — so the date check that
   * made ignoring it safe has to survive the change. This is that check.
   */
  it("refuses a scheduleId belonging to another date", async () => {
    const otherDay = key("2026-12-11");
    const elsewhere = await makeSchedule({
      day: otherDay,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: DAY,
          scheduleId: elsewhere.id,
        }),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("offers the alternatives when the default window is closed", async () => {
    // Close 08:00–14:00, which covers the 09:00 default departure.
    await makeClosure({ day: DAY, startMinutes: at(8), endMinutes: at(14) });
    const evening = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
      overrideStartMinutes: at(17, 30),
      overrideEndMinutes: at(18, 30),
    });

    const error = await caller.user
      .createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: DAY }),
      )
      .catch((e) => e);

    expect(error).toMatchObject({ code: "CONFLICT" });

    const conflict = conflictOf(error);
    expect(conflict.subCode).toBe("SCHEDULE_PICK_REQUIRED");
    // A sentence the customer can act on, not a silent substitution onto a
    // departure they never chose.
    expect(conflict.alternatives).toHaveLength(1);
    expect(conflict.alternatives![0].scheduleId).toBe(evening.id);
    expect(conflict.alternatives![0].seatsLeft).toBe(
      base.bookingConfig.maxBoatSeat,
    );

    // Nothing was reserved and no order was created.
    expect(await db.booking.count()).toBe(0);
  });

  it("does not offer a departure that is already full", async () => {
    await makeClosure({ day: DAY, startMinutes: at(8), endMinutes: at(14) });
    const evening = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
      overrideStartMinutes: at(17, 30),
      overrideEndMinutes: at(18, 30),
    });
    await fillSeats(evening.id, base.bookingConfig.maxBoatSeat);

    const error = await caller.user
      .createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: DAY }),
      )
      .catch((e) => e);

    const conflict = conflictOf(error);
    // Empty is meaningful and different from absent: the date was checked and
    // has nothing left, so the UI says so rather than showing an empty picker.
    expect(conflict.alternatives).toEqual([]);
  });
});

describe("the two departures hold seats independently", () => {
  it("filling the morning does not close the evening", async () => {
    const morning = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    const evening = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
      overrideStartMinutes: at(17, 30),
      overrideEndMinutes: at(18, 30),
    });

    await fillSeats(morning.id, base.bookingConfig.maxBoatSeat);

    // The morning is full, so the default window is refused...
    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({ packageId: base.pkg.id, selectedScheduleDate: DAY }),
      ),
    ).rejects.toMatchObject({ code: "UNPROCESSABLE_CONTENT" });

    // ...while the evening sells normally. Under the old model these were the
    // same slot on the same day and could not differ.
    const res = await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: DAY,
        scheduleId: evening.id,
        email: "evening@test.invalid",
      }),
    );
    expect(res.scheduleId).toBe(evening.id);
  });
});

describe("closures still stop everything they cover", () => {
  it("a whole-day closure refuses both departures", async () => {
    // 1440 minutes: IST midnight to the next IST midnight.
    await makeClosure({ day: DAY });

    await expect(
      caller.admin.schedule.createNewSchedule({
        packageId: base.pkg.id,
        ScheduleDate: DAY,
        overrideStartMinutes: at(15, 30),
        overrideEndMinutes: at(16, 30),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      caller.admin.schedule.createNewSchedule({
        packageId: base.pkg.id,
        ScheduleDate: DAY,
        overrideStartMinutes: at(17, 30),
        overrideEndMinutes: at(18, 30),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("a window closure refuses only what it covers", async () => {
    await makeClosure({ day: DAY, startMinutes: at(15), endMinutes: at(17) });

    // 15:30–16:30 is inside it.
    await expect(
      caller.admin.schedule.createNewSchedule({
        packageId: base.pkg.id,
        ScheduleDate: DAY,
        overrideStartMinutes: at(15, 30),
        overrideEndMinutes: at(16, 30),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // 17:30–18:30 is clear.
    await expect(
      caller.admin.schedule.createNewSchedule({
        packageId: base.pkg.id,
        ScheduleDate: DAY,
        overrideStartMinutes: at(17, 30),
        overrideEndMinutes: at(18, 30),
      }),
    ).resolves.toBeTruthy();
  });
});
