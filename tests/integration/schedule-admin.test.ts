/**
 * The admin schedule-write procedures, against a real database.
 *
 * Written for two defects found together. An admin tried to create a LUNCH
 * schedule at 23:00 -> 08:25 to test whether overlapping schedules were
 * rejected, and got "Something went wrong, Please try again. and report to
 * developer." with nothing in the server log. Neither half of that was the
 * overlap:
 *
 *   - The wrap was 565 minutes, over the old MAX_CRUISE_MINUTES = 360, so
 *     `deriveScheduleInstants` refused to guess and returned `endsAt: null`.
 *     That is illegal on a non-BLOCKED row (`Schedule_instants_present`), so
 *     Postgres raised a 23514 that the router discarded unlogged.
 *   - Overlap was never checked at all. The only collision rule was one row per
 *     (day, slot), which cannot see that a BREAKFAST 10:00-12:00 and a LUNCH
 *     11:00-13:00 put the same boat in two places.
 *
 * Assertions are written in IST terms and must hold under any host timezone,
 * which is what `make test-matrix` checks.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted above the `caller` import below, so the stub is in place before
// appRouter is constructed. AdminProcedure runs `isAdmin`, which calls the real
// NextAuth `auth()` — there is no session in a test process, and every one of
// these procedures would throw UNAUTHORIZED before reaching the code under test.
vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { db } from "@/db";
import {
  dayKeyToDateColumn,
  formatIstRange,
  istDayKeyOf,
  type IstDayKey,
} from "@/lib/datetime";
import { caller } from "../helpers/trpc";
import { resetDb, type Baseline } from "../helpers/db";
import { makeClosure } from "../helpers/factories";

const key = (s: string) => s as IstDayKey;

/** The date from the original report. */
const DAY = key("2026-08-25");
const NEXT_DAY = key("2026-08-26");

/** Minutes from IST midnight, the wire format the dashboard sends. */
const at = (hour: number, minute = 0) => hour * 60 + minute;

let base: Baseline;

beforeEach(async () => {
  // 09:00 IST / 240 min, BREAKFAST category. Every schedule below overrides the
  // times explicitly, so the package default only matters where stated.
  base = await resetDb();
});

/**
 * Create a schedule through the real procedure.
 *
 * Took a slot as its first argument until 2026-08-decouple-slots. Every call
 * passes an explicit window, which is now the only thing distinguishing one
 * sailing from another on a date.
 */
async function create(
  ScheduleDate: IstDayKey,
  startMinutes: number | null,
  endMinutes: number | null,
) {
  return await caller.admin.schedule.createNewSchedule({
    packageId: base.pkg.id,
    ScheduleDate,
    overrideStartMinutes: startMinutes,
    overrideEndMinutes: endMinutes,
  });
}

describe("The reported failure — LUNCH 2026-08-25, 23:00 -> 08:25", () => {
  it("creates an overnight sailing instead of a 500", async () => {
    const created = await create(DAY, at(23), at(8, 25));

    const row = await db.schedule.findUniqueOrThrow({
      where: { id: created.id },
    });

    expect(istDayKeyOf(row.startsAt!)).toBe(DAY);
    expect(istDayKeyOf(row.endsAt!)).toBe(NEXT_DAY);
    expect(formatIstRange(row.startsAt, row.endsAt)).toBe(
      "11:00 PM – 8:25 AM (+1)",
    );
    expect(row.isTimeOverridden).toBe(true);
    expect(row.scheduleStatus).toBe("AVAILABLE");
  });

  it("leaves no AVAILABLE row without both instants", async () => {
    await create(DAY, at(23), at(8, 25));

    // The invariant the whole 500 came from. Cheap enough to assert directly.
    const halfTimed = await db.schedule.count({
      where: {
        scheduleStatus: { not: "BLOCKED" },
        OR: [{ startsAt: null }, { endsAt: null }],
      },
    });
    expect(halfTimed).toBe(0);
  });
});

describe("Overlap between different slots on the same day", () => {
  it("rejects a LUNCH that runs through an existing BREAKFAST", async () => {
    await create(DAY, at(10), at(12));

    // Silently allowed before this change: different slot, so the
    // (day, schedulePackage) check never saw it.
    await expect(create(DAY, at(11), at(13))).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("names the clashing package and its window", async () => {
    await create(DAY, at(10), at(12));

    await expect(
      create(DAY, at(11), at(13)),
    ).rejects.toThrow(/Test Breakfast Cruise/);
    await expect(
      create(DAY, at(11), at(13)),
    ).rejects.toThrow(/10:00 AM – 12:00 PM/);
  });

  it("writes nothing when it rejects", async () => {
    await create(DAY, at(10), at(12));
    await expect(create(DAY, at(11), at(13))).rejects.toThrow();

    expect(await db.schedule.count()).toBe(1);
  });

  it("allows back-to-back sailings — the interval is half-open", async () => {
    await create(DAY, at(10), at(12));
    // Departs the minute the other returns. Not a clash; it is how the boat runs.
    await expect(create(DAY, at(12), at(14))).resolves.toBeTruthy();

    expect(await db.schedule.count()).toBe(2);
  });
});

describe("Overlap across the IST day boundary", () => {
  // The case a same-day check misses, and the reason findOverlappingSchedule
  // scans a full MAX_SAILING_MINUTES back rather than filtering on `day`.
  it("rejects a next-morning BREAKFAST under an overnight LUNCH", async () => {
    await create(DAY, at(23), at(8, 25));

    await expect(
      create(NEXT_DAY, at(7), at(9)),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("allows one that starts after the overnight sailing returns", async () => {
    await create(DAY, at(23), at(8, 25));

    await expect(
      create(NEXT_DAY, at(9), at(11)),
    ).resolves.toBeTruthy();
  });
});

describe("Rules the overlap check must not displace", () => {
  /**
   * INVERTED by 2026-08-decouple-slots — this is the headline feature.
   *
   * The test here read "still rejects a second schedule in the same slot on the
   * same day", guarding `@@unique([day, schedulePackage])`. That constraint is
   * exactly what made a second evening departure impossible, and removing it is
   * the point of the migration. What must still hold is that the two do not
   * OVERLAP, which the test below asserts.
   */
  it("allows two departures of the same package on one day", async () => {
    const early = await create(DAY, at(15, 30), at(16, 30));
    const late = await create(DAY, at(17, 30), at(18, 30));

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
  });

  it("still refuses a third that overlaps either of them", async () => {
    await create(DAY, at(15, 30), at(16, 30));
    await create(DAY, at(17, 30), at(18, 30));

    // 16:00–17:00 straddles the first.
    await expect(create(DAY, at(16), at(17))).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("allows a back-to-back departure, because the range is half-open", async () => {
    await create(DAY, at(15, 30), at(16, 30));
    // Starts exactly when the previous returns: not a clash.
    await expect(create(DAY, at(16, 30), at(17, 30))).resolves.toBeTruthy();
  });

  it("rejects a return time equal to the departure", async () => {
    // Reads as a 24-hour sailing once the ceiling is gone, and every CHECK
    // accepts that row — so zod has to catch it.
    await expect(create(DAY, at(13), at(13))).rejects.toThrow(
      /same as the departure time/,
    );
  });

  /**
   * INVERTED by 2026-08-decouple-slots, and worth reading as a pair with the
   * test below.
   *
   * This used to assert that a BLOCKED row was NOT a clash — true at the time,
   * and the bug: a blocked row carried no instants, so it collided with
   * nothing, and a sailing could be created straight through a "closed" slot.
   * The row only stopped the app from creating the one schedule that slot could
   * have held.
   *
   * A closure now carries a real window and is inside the exclusion constraint,
   * so it blocks what it covers and permits what it does not.
   */
  it("refuses a sailing inside a closed window", async () => {
    await caller.admin.schedule.blockScheduleByDateAndStatus({
      ScheduleDate: DAY,
      overrideStartMinutes: at(18),
      overrideEndMinutes: at(22),
    });

    await expect(create(DAY, at(19), at(21))).rejects.toThrow(/closed/i);
  });

  it("permits a sailing outside a closed window", async () => {
    await caller.admin.schedule.blockScheduleByDateAndStatus({
      ScheduleDate: DAY,
      overrideStartMinutes: at(18),
      overrideEndMinutes: at(22),
    });

    // Half-open [start, end): 22:00 touches the closure's end and does not
    // overlap it, exactly as a back-to-back sailing does not clash.
    await expect(create(DAY, at(22), at(23))).resolves.toBeTruthy();
  });

  it("closes the whole day when given no window", async () => {
    await caller.admin.schedule.blockScheduleByDateAndStatus({
      ScheduleDate: DAY,
    });

    // A whole-day closure spans 1440 minutes, so nothing that day fits.
    await expect(create(DAY, at(6), at(8))).rejects.toThrow(/closed/i);
    await expect(create(DAY, at(22), at(23, 59))).rejects.toThrow(/closed/i);
    // ...but the next day is untouched.
    await expect(create(NEXT_DAY, at(10), at(12))).resolves.toBeTruthy();
  });
});

describe("updateSchedule", () => {
  it("does not conflict with the row being edited", async () => {
    const existing = await create(DAY, at(11), at(13));

    // Same window, re-submitted. Without excludeScheduleId this row overlaps
    // itself and every update fails.
    await expect(
      caller.admin.schedule.updateSchedule({
        scheduleId: existing.id,
        packageId: base.pkg.id,
        overrideStartMinutes: at(11),
        overrideEndMinutes: at(13),
      }),
    ).resolves.toBeTruthy();
  });

  it("rejects a move onto another sailing's window", async () => {
    await create(DAY, at(10), at(12));
    const later = await create(DAY, at(14), at(16));

    await expect(
      caller.admin.schedule.updateSchedule({
        scheduleId: later.id,
        packageId: base.pkg.id,
        overrideStartMinutes: at(11), // straight into the earlier window
        overrideEndMinutes: at(13),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("allows a move to a free window", async () => {
    await create(DAY, at(10), at(12));
    const later = await create(DAY, at(14), at(16));

    const updated = await caller.admin.schedule.updateSchedule({
      scheduleId: later.id,
      packageId: base.pkg.id,
      overrideStartMinutes: at(13),
      overrideEndMinutes: at(14),
    });
    // Asserted on the rendered range rather than the raw instants: this is the
    // value the dashboard shows, and it is what `make test-matrix` re-runs
    // under six timezones.
    expect(formatIstRange(updated.startsAt, updated.endsAt)).toBe(
      "1:00 PM – 2:00 PM",
    );
  });
});

describe("editing a package's departure moves every future schedule with it", () => {
  /**
   * The single admin action with the widest blast radius, and the one that had
   * no overlap check at all.
   *
   * Changing `startMinutesIst` re-derives instants for every future schedule
   * that inherits the package time — often hundreds of rows. Writing them blind
   * walks the whole calendar: shift BREAKFAST from 09:00 to 11:00 and every
   * future breakfast lands on top of that day's lunch, all at once, with no
   * record of what moved.
   */
  const FUTURE = key(
    istDayKeyOf(new Date(Date.now() + 40 * 24 * 3_600_000)),
  );

  async function inheritedBreakfastOn(day: IstDayKey) {
    // No overrides: this schedule follows the package's own time.
    return create(day, null, null);
  }

  it("moves inherited future schedules when there is nothing in the way", async () => {
    await inheritedBreakfastOn(FUTURE);

    await caller.admin.packages.updatePackageDetails({
      id: base.pkg.id,
      title: base.pkg.title,
      description: base.pkg.description,
      duration: 120,
      startMinutesIst: 420, // 07:00 IST
      adultPrice: base.pkg.adultPrice / 100,
      childPrice: base.pkg.childPrice / 100,
    });

    const moved = await db.schedule.findFirstOrThrow({
      where: { packageId: base.pkg.id, isTimeOverridden: false },
    });
    expect(formatIstRange(moved.startsAt, moved.endsAt)).toBe(
      "7:00 AM – 9:00 AM",
    );
  });

  it("refuses the edit when the move would collide, and changes nothing", async () => {
    await inheritedBreakfastOn(FUTURE);
    // A fixed 13:00–15:00 LUNCH the breakfast is about to be walked into.
    await create(FUTURE, at(13), at(15));

    const before = await db.schedule.findMany({
      select: { id: true, startsAt: true, endsAt: true },
      orderBy: { id: "asc" },
    });

    await expect(
      caller.admin.packages.updatePackageDetails({
        id: base.pkg.id,
        title: base.pkg.title,
        description: base.pkg.description,
        duration: 240,
        startMinutesIst: at(12), // 12:00–16:00, straight through the lunch
        adultPrice: base.pkg.adultPrice / 100,
        childPrice: base.pkg.childPrice / 100,
      }),
    ).rejects.toThrow(/clash/i);

    // ALL OR NOTHING. A partial application would leave some sailings moved and
    // some not, with nothing recording which — worse than either outcome.
    const after = await db.schedule.findMany({
      select: { id: true, startsAt: true, endsAt: true },
      orderBy: { id: "asc" },
    });
    expect(after).toEqual(before);

    // And the package itself must not have been updated either.
    const pkg = await db.package.findFirstOrThrow({ where: { id: base.pkg.id } });
    expect(pkg.startMinutesIst).toBe(base.pkg.startMinutesIst);
  });

  it("says how much would have moved, so the admin can judge the blast radius", async () => {
    await inheritedBreakfastOn(FUTURE);
    await create(FUTURE, at(13), at(15));

    await expect(
      caller.admin.packages.updatePackageDetails({
        id: base.pkg.id,
        title: base.pkg.title,
        description: base.pkg.description,
        duration: 240,
        startMinutesIst: at(12),
        adultPrice: base.pkg.adultPrice / 100,
        childPrice: base.pkg.childPrice / 100,
      }),
    ).rejects.toThrow(/Nothing has been changed/);
  });
});

describe("the database refuses overlapping sailings even when the app check is bypassed", () => {
  /**
   * `findOverlappingSchedule` is check-then-write: two concurrent creates can
   * both read "no conflict" and both write. It stays, because it is what
   * produces a message naming the clashing package — but it cannot make the
   * invariant true on its own, and there are now four writers (two admin
   * procedures, the customer intent-time check, and the payment webhook).
   *
   * These go around the app entirely, straight at Prisma, which is the only way
   * to test what the DATABASE guarantees rather than what the router remembers
   * to ask.
   *
   * The constraint is installed by tests/setup-test-db.sh — `prisma db push`
   * neither creates nor drops it, exactly like the six CHECKs. That script
   * applies prisma/sql/2026-08-schedule-overlap/001 and then lets
   * 2026-08-decouple-slots/006_contract.sql DROP and re-ADD it wider, which is
   * the same replacement production performs; 006 is the shape under test.
   */
  const raw = (
    day: IstDayKey,
    startsAt: string,
    endsAt: string,
    scheduleStatus: "AVAILABLE" | "BLOCKED" = "AVAILABLE",
  ) =>
    db.schedule.create({
      data: {
        day: new Date(`${day}T00:00:00.000Z`),
        scheduleStatus,
        // A closure belongs to the boat, not a package —
        // `Schedule_closure_has_no_package` refuses one that carries a package.
        packageId: scheduleStatus === "BLOCKED" ? null : base.pkg.id,
        startsAt: new Date(startsAt),
        endsAt: new Date(endsAt),
        isTimeOverridden: true,
      },
    });

  // 2026-08-25, IST. 09:00 IST = 03:30Z.
  const D = key("2026-08-25");

  it("rejects a second sailing that overlaps the first", async () => {
    await raw(D, "2026-08-25T03:30:00Z", "2026-08-25T07:30:00Z");

    await expect(
      raw(D, "2026-08-25T05:30:00Z", "2026-08-25T08:30:00Z"),
    ).rejects.toThrow(/Schedule_no_overlapping_sailings|exclusion constraint/i);

    expect(await db.schedule.count()).toBe(1);
  });

  it("accepts a back-to-back sailing, which is how the boat is actually run", async () => {
    await raw(D, "2026-08-25T03:30:00Z", "2026-08-25T07:30:00Z");
    await raw(D, "2026-08-25T07:30:00Z", "2026-08-25T09:30:00Z");

    // Touching endpoints are not a clash — the constraint uses a half-open
    // '[)' range, matching `intervalsOverlap`.
    expect(await db.schedule.count()).toBe(2);
  });

  /**
   * INVERTED by 2026-08-decouple-slots.
   *
   * This asserted that a BLOCKED marker could sit on top of a real sailing —
   * true then, because a marker carried no instants and the constraint's WHERE
   * clause excluded it outright. It was also the hole: nothing at the database
   * level stopped a sailing being created straight through a closed slot.
   *
   * A closure now carries a window and is inside the constraint, so the
   * database refuses the overlap however it is written.
   */
  it("refuses a closure laid over a real sailing", async () => {
    await raw(D, "2026-08-25T03:30:00Z", "2026-08-25T07:30:00Z");

    await expect(
      raw(D, "2026-08-25T04:30:00Z", "2026-08-25T06:30:00Z", "BLOCKED"),
    ).rejects.toThrow(/23P01|exclusion constraint/);
  });

  it("refuses a sailing laid inside a closure", async () => {
    await raw(D, "2026-08-25T12:00:00Z", "2026-08-25T18:00:00Z", "BLOCKED");

    await expect(
      raw(D, "2026-08-25T13:00:00Z", "2026-08-25T15:00:00Z"),
    ).rejects.toThrow(/23P01|exclusion constraint/);
  });

  /**
   * THE CONSTRAINT IS GLOBAL — this is the test that says so.
   *
   * 006_contract.sql carried a grandfather clause for a while:
   *
   *     AND "startsAt" >= TIMESTAMPTZ '2026-06-01 00:00:00+05:30'
   *
   * added because production held historical overlapping pairs and an exclusion
   * constraint validates on ADD, so the statement aborted without it. Both pairs
   * are now resolved upstream instead (002 deletes 2026-05-03 on the owner's
   * decision; 2025-11-13 dissolves once the tz backfill is re-run after the typo
   * fix), and the clause is gone.
   *
   * Every other fixture in this file uses a 2026-08 date, which sits ABOVE that
   * cutoff — so all of them passed just as happily under the grandfathered
   * constraint, and none of them can tell the two apart. This one is below it.
   * If the exemption ever comes back, this is the only test that fails.
   *
   * A partial-index predicate must also hold for BOTH rows before they are
   * compared, so the second case here — new row against old row — was never
   * caught by the database at all while the cutoff existed.
   */
  describe("no grandfather cutoff", () => {
    const HISTORIC = key("2019-01-05");

    it("rejects an overlap entirely below the old 2026-06-01 cutoff", async () => {
      await raw(HISTORIC, "2019-01-05T04:30:00Z", "2019-01-05T06:30:00Z");

      await expect(
        raw(HISTORIC, "2019-01-05T05:30:00Z", "2019-01-05T07:30:00Z"),
      ).rejects.toThrow(/Schedule_no_overlapping_sailings|exclusion constraint/i);

      expect(await db.schedule.count()).toBe(1);
    });

    it("rejects a present-day sailing overlapping a historical one", async () => {
      await raw(HISTORIC, "2019-01-05T04:30:00Z", "2019-01-05T06:30:00Z");

      // Same instants, so they genuinely collide; only `day` differs in intent.
      await expect(
        raw(HISTORIC, "2019-01-05T05:00:00Z", "2019-01-05T08:00:00Z"),
      ).rejects.toThrow(/23P01|exclusion constraint/);
    });
  });
});

/**
 * The "block multiple schedules" calendar.
 *
 * Both queries behind it broke in ways `tsc` cannot see, which is why they are
 * exercised here rather than trusted:
 *
 *   - `getAvailableSchedules` was left with an EMPTY `_count: {}` when the slot
 *     column was removed from it. That is a Prisma VALIDATION ERROR at runtime,
 *     not "count nothing" — the query threw, the calendar never left
 *     `isLoading`, and every day cell spun for ever.
 *   - `getBlockedScheduleDays` asked for days with exactly FIVE BLOCKED rows,
 *     which was how "the whole day is shut" looked when a date had five slots.
 *     A closure is one row now, so it matched nothing and the calendar showed
 *     no blocked days at all.
 */
describe("the blocked-days calendar", () => {
  const CAL_DAY = key("2026-11-05");

  it("runs both queries without throwing", async () => {
    await create(CAL_DAY, at(10), at(12));

    // The assertion that fails on an empty `_count`: it throws rather than
    // returning a wrong answer, so simply completing is the test.
    const result = await caller.admin.schedule.getBlockedSchedulesByDateRangeQuery(
      { fromDate: key("2026-11-01"), toDate: key("2026-11-30") },
    );

    expect(result.availableDates).toContain(CAL_DAY);
    expect(result.blockedDates).not.toContain(CAL_DAY);
  });

  it("counts a day closed by ONE whole-day closure", async () => {
    await makeClosure({ day: CAL_DAY });

    const result = await caller.admin.schedule.getBlockedSchedulesByDateRangeQuery(
      { fromDate: key("2026-11-01"), toDate: key("2026-11-30") },
    );

    expect(result.blockedDates).toContain(CAL_DAY);
  });

  it("does NOT count a day that is only partly closed", async () => {
    // The shape the "close this window" button writes.
    await makeClosure({ day: CAL_DAY, startMinutes: at(17, 30), endMinutes: at(19, 30) });

    const result = await caller.admin.schedule.getBlockedSchedulesByDateRangeQuery(
      { fromDate: key("2026-11-01"), toDate: key("2026-11-30") },
    );

    expect(result.blockedDates).not.toContain(CAL_DAY);
  });

  it("counts a day closed by two adjacent half-day closures", async () => {
    // Coverage is summed, not matched against a single 1440-minute row, so an
    // admin closing a day in two halves means the same thing. Safe to add
    // without merging because the exclusion constraint forbids overlap.
    await makeClosure({ day: CAL_DAY, startMinutes: 0, endMinutes: at(12) });
    await makeClosure({ day: CAL_DAY, startMinutes: at(12), endMinutes: 1440 });

    const result = await caller.admin.schedule.getBlockedSchedulesByDateRangeQuery(
      { fromDate: key("2026-11-01"), toDate: key("2026-11-30") },
    );

    expect(result.blockedDates).toContain(CAL_DAY);
  });
});
