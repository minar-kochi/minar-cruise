/**
 * "Today onwards" — the `@db.Date` filters, against a real database.
 *
 * `Schedule.day` is `@db.Date`: a calendar day in IST, hydrated by Prisma as
 * UTC midnight. `new Date(Date.now())` is an instant. Seven reads compared the
 * two, and the correct filter is against the day COLUMN the IST day maps to —
 * `day: { gte: dayKeyToDateColumn(istToday()) }`, which
 * `admin.schedule.getSchedulesInfinity` already did. That procedure is
 * exercised here too, as a positive control, so a green file proves the pattern
 * rather than merely proving the bug.
 *
 * WHAT THE BUG IS NOT. Reading `day >= new Date(Date.now())` the obvious
 * prediction is: IST day D is stored as `D 00:00Z`, an instant on IST day D
 * lies in `[D-1 18:30Z, D 18:30Z)`, so for any now in `[D 00:00Z, D 18:30Z)` —
 * 05:30 IST to midnight IST, the whole Indian business day — day D fails its
 * own filter and today's sailings vanish. That is wrong, and this file was
 * written expecting it and did not find it. `MIDDAY_IST` below is that
 * prediction, and it was green before a line of production code changed.
 *
 * WHAT IT IS. Prisma does not send an instant to a `@db.Date` column. It
 * truncates the value to a bare DATE on its UTC fields, and Postgres compares
 * at date granularity. So the broken sites never asked "day >= this instant";
 * they asked `day >= <the UTC calendar date right now>` — TZ-independent, and
 * in agreement with `istToday()` for 18.5 hours out of every 24.
 *
 * That inverts the failure. From 00:00Z to 18:30Z the UTC date and the IST date
 * coincide and the queries are accidentally right, so nothing vanishes during
 * the Indian business day. The damage is at the other end: from 18:30Z to
 * midnight UTC — 00:00 to 05:30 IST, when India has already turned the page —
 * the UTC date still names yesterday, so every one of these lists kept serving
 * a day that was over. An admin opening the schedule board at 2am IST was
 * offered sailings that had already sailed. It is the mirror image of the
 * predicted defect, and it is why `BEFORE_ROLL`/`AFTER_ROLL`, not `MIDDAY_IST`,
 * are the assertions with teeth. `MIDDAY_IST` stays anyway: it is the case a
 * future reader will assume is the failing one, and a green assertion is how
 * they find out it is not.
 *
 * `bookingLink.ts`'s `startOfToday()` was a second, independent mistake:
 * host-local `setHours(0, 0, 0, 0)`, then truncated to its UTC date by the same
 * rule. Under TZ=UTC that lands on the UTC date and degenerates into exactly
 * the bug above. Under a host far from UTC it does not: the local midnight of
 * the host's day can fall on either side of the UTC date boundary, so the filter
 * drifts a further day in whichever direction the host offset points.
 * `EARLY_IST_MORNING` is the case that separates the two — green everywhere for
 * the `Date.now()` sites, red for this one on any host that is not near UTC.
 *
 * CLOCK CONTROL — read before adding a case. `vi.setSystemTime` moves the
 * JS `Date` in THIS process. It does NOT move the database's `now()`. Anything
 * compared in raw SQL against `now()` — `SEAT_CONSUMING_SQL` in
 * src/lib/helpers/seatConsumption.ts is the one that matters — keeps running on
 * the real wall clock while these tests believe it is 2026. So only fake the
 * clock for filters computed in JS and passed to Prisma as a parameter, and
 * never arrange a fixture whose correctness depends on the database agreeing
 * about what time it is. Every booking seeded below is CONFIRMED, which
 * consumes a seat unconditionally, precisely so that no assertion here depends
 * on a hold expiry — that is the one thing in reach of these readers that the
 * database would judge against its own clock rather than the frozen one.
 *
 * `toFake: ["Date"]` only, for the reason tests/integration/booking-cutoff.test.ts
 * records: faking timers wholesale also captures the `setTimeout` Prisma uses
 * for connection and transaction timeouts, and the suite hangs instead of
 * failing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted above the `caller` import, so the stub is in place before appRouter is
// constructed. The positive control is an AdminProcedure, which runs `isAdmin`
// -> the real NextAuth `auth()`; there is no session in a test process and it
// would throw UNAUTHORIZED long before reaching the query under test.
vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { dayKeyOfDateColumn, type IstDayKey } from "@/lib/datetime";
import { getAllBookingDataFromToday } from "@/db/data/dto/booking";
import { getSelectableSchedulesForLink } from "@/db/data/dto/bookingLink";
import {
  getAllSchedules,
  getManySchedulesAndTotalBookingCount,
  getScheduleWithBookingCount,
  getSchedulesAndBookingByDate,
  getupComingScheduleDates,
} from "@/db/data/dto/schedule/schedule";
import { caller } from "../helpers/trpc";
import { resetDb, type Baseline } from "../helpers/db";
import { key, makeBooking, makeSchedule } from "../helpers/factories";

const YESTERDAY = key("2026-09-22");
const TODAY = key("2026-09-23");
const TOMORROW = key("2026-09-24");

/**
 * 15:30 IST on TODAY — an utterly ordinary moment for an admin to open the
 * schedule list, and the case the header calls the falsified prediction.
 *
 * It was green before the fix and is green after it, because the UTC date and
 * the IST date agree here. Keeping it is the point: it is the only thing
 * standing between the next reader and the same wrong theory.
 */
const MIDDAY_IST = new Date("2026-09-23T10:00:00Z");

/** 23:59:59 IST on YESTERDAY — one second before the IST day rolls. */
const BEFORE_ROLL = new Date("2026-09-22T18:29:59Z");

/** 00:00:01 IST on TODAY — one second after it. */
const AFTER_ROLL = new Date("2026-09-22T18:30:01Z");

/**
 * 06:30 IST on TODAY — an early-shift admin, and the instant that separates the
 * two bugs.
 *
 * The UTC date here is already TODAY, so every `Date.now()` site is accidentally
 * right no matter what the host zone is. Host-local midnight is not: at +14 the
 * host is 15 hours into TODAY and its midnight was YESTERDAY 10:00Z; at -2:30
 * the host is still on YESTERDAY entirely. Both truncate to YESTERDAY's UTC
 * date and resurrect a finished day. Under TZ=UTC they coincide and nothing
 * shows — which is precisely why this case only earns its keep under
 * `make test-matrix`.
 */
const EARLY_IST_MORNING = new Date("2026-09-23T01:00:00Z");

/**
 * Every fixture sails 20:00 -> 22:00 IST, i.e. LATER on its own day than
 * MIDDAY_IST. That matters: it makes "today's sailing is missing" impossible to
 * excuse as "it had already departed". The windows also cannot collide with
 * each other, which `Schedule_no_overlapping_sailings` would reject.
 */
const DEPART_MINUTES = 1200;
const RETURN_MINUTES = 1320;

/** Adults per day, so a reader that selects no day can still be identified. */
const ADULTS: Record<string, number> = {
  [YESTERDAY]: 1,
  [TODAY]: 2,
  [TOMORROW]: 3,
};

let base: Baseline;

function freeze(at: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
}

/** Sorted, because four of the seven readers have no `orderBy` at all. */
const sorted = (keys: IstDayKey[]) => [...keys].sort();

const daysOf = (rows: ReadonlyArray<{ day: Date }>) =>
  sorted(rows.map((r) => dayKeyOfDateColumn(r.day)));

beforeEach(async () => {
  // Seeded on the REAL clock. Nothing here depends on "now", and creating rows
  // under a frozen 2026 clock would only invite a `createdAt` surprise.
  base = await resetDb();

  for (const day of [YESTERDAY, TODAY, TOMORROW]) {
    const schedule = await makeSchedule({
      day,
      packageId: base.pkg.id,
      overrideStartMinutes: DEPART_MINUTES,
      overrideEndMinutes: RETURN_MINUTES,
    });
    await makeBooking({
      scheduleId: schedule.id,
      numOfAdults: ADULTS[day],
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * The six `day: { gte: ... }` readers plus the one correct procedure, reduced
 * to the only thing under test: which IST days come back.
 *
 * `getAllBookingDataFromToday` is missing on purpose — it selects no `day` at
 * all, so it gets its own block below.
 *
 * Only three of the seven had a live caller when this was written:
 * `getScheduleWithBookingCount` (admin/booking.ts), `getupComingScheduleDates`
 * (the admin schedule dispatcher) and `getSelectableSchedulesForLink`
 * (admin/bookingLink.ts). `getManySchedulesAndTotalBookingCount` and
 * `getSchedulesAndBookingByDate` are imported by AllSchedules.tsx but its only
 * call is commented out; `getAllSchedules` and `getAllBookingDataFromToday` are
 * referenced by nothing but their own type aliases. They are covered here
 * regardless — an exported reader with a date filter is one import away from
 * being live again, and a test is cheaper than rediscovering this.
 */
const READERS: ReadonlyArray<{
  name: string;
  read: () => Promise<IstDayKey[]>;
}> = [
  {
    name: "schedule.ts getScheduleWithBookingCount",
    read: async () =>
      daysOf(await getScheduleWithBookingCount({ cursor: null, limit: 50 })),
  },
  {
    name: "schedule.ts getManySchedulesAndTotalBookingCount",
    read: async () => daysOf((await getManySchedulesAndTotalBookingCount()) ?? []),
  },
  {
    name: "schedule.ts getupComingScheduleDates",
    read: async () => sorted(((await getupComingScheduleDates()) ?? []).map((r) => r.date)),
  },
  {
    name: "schedule.ts getAllSchedules",
    read: async () => daysOf((await getAllSchedules()) ?? []),
  },
  {
    name: "schedule.ts getSchedulesAndBookingByDate",
    read: async () => daysOf((await getSchedulesAndBookingByDate()) ?? []),
  },
  {
    name: "bookingLink.ts getSelectableSchedulesForLink",
    read: async () => daysOf((await getSelectableSchedulesForLink({})).schedules),
  },
  {
    name: "admin.schedule.getSchedulesInfinity (POSITIVE CONTROL — already correct)",
    read: async () =>
      daysOf(
        (await caller.admin.schedule.getSchedulesInfinity({ limit: 50, cursor: null }))
          .schedules,
      ),
  },
];

describe.each(READERS)("$name", ({ read }) => {
  it("still lists today's evening sailing at 15:30 IST", async () => {
    freeze(MIDDAY_IST);
    expect(await read()).toEqual([TODAY, TOMORROW]);
  });

  it("still includes yesterday one second before the IST day rolls", async () => {
    freeze(BEFORE_ROLL);
    expect(await read()).toEqual([YESTERDAY, TODAY, TOMORROW]);
  });

  it("drops yesterday one second after the IST day rolls", async () => {
    freeze(AFTER_ROLL);
    expect(await read()).toEqual([TODAY, TOMORROW]);
  });

  it("is still on today's side of the line at 06:30 IST, on any host", async () => {
    freeze(EARLY_IST_MORNING);
    expect(await read()).toEqual([TODAY, TOMORROW]);
  });
});

/**
 * `getAllBookingDataFromToday` selects the booking payload and nothing that
 * identifies the sailing — no id, no day. The party sizes are the only handle,
 * which is why the fixtures above give each day a distinct adult count.
 */
describe("booking.ts getAllBookingDataFromToday", () => {
  const partySizes = async () =>
    ((await getAllBookingDataFromToday()) ?? [])
      .flatMap((row) => row.Booking.map((b) => b.numOfAdults))
      .sort();

  it("still returns today's booking at 15:30 IST", async () => {
    freeze(MIDDAY_IST);
    expect(await partySizes()).toEqual([ADULTS[TODAY], ADULTS[TOMORROW]]);
  });

  it("still includes yesterday one second before the IST day rolls", async () => {
    freeze(BEFORE_ROLL);
    expect(await partySizes()).toEqual([
      ADULTS[YESTERDAY],
      ADULTS[TODAY],
      ADULTS[TOMORROW],
    ]);
  });

  it("drops yesterday one second after the IST day rolls", async () => {
    freeze(AFTER_ROLL);
    expect(await partySizes()).toEqual([ADULTS[TODAY], ADULTS[TOMORROW]]);
  });

  it("is still on today's side of the line at 06:30 IST, on any host", async () => {
    freeze(EARLY_IST_MORNING);
    expect(await partySizes()).toEqual([ADULTS[TODAY], ADULTS[TOMORROW]]);
  });
});
