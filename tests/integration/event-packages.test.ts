/**
 * Special-event packages: a New Year's Eve cruise that departs 23:00 on 31
 * December and returns 02:30 on 1 January.
 *
 * Three things stood in the way, and each group below pins one of them:
 *
 *   1. The dashboard could not schedule it. The admin timer sent the package's
 *      return as `start + duration` (1590), which `istMinutesSchema` rejects.
 *   2. It could not be created as what it is. Every CUSTOM package was treated
 *      as the enquiry-only "Custom Packages" row: hidden from every public read,
 *      refused at payment, and its sailings marked EXCLUSIVE — which also
 *      closed the date for every other package.
 *   3. Nothing stopped a large party opening a "New Year" sailing on a random
 *      September evening. `onlyScheduledSailings` is that switch.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { db } from "@/db";
import { caller, bookingInput } from "../helpers/trpc";
import { resetDb, type Baseline } from "../helpers/db";
import { key } from "../helpers/factories";
import { getPackageById } from "@/db/data/dto/package";
import { istDayKeyOf, istMinutesOfInstant } from "@/lib/datetime";
import type { ScheduleConflictError } from "@/Types/Schedule/ScheduleConflictError";

const NYE = key("2026-12-31");
const RANDOM_EVENING = key("2026-12-10");

let base: Baseline;

async function makeEventPackage(
  overrides: { onlyScheduledSailings?: boolean; isBookableOnline?: boolean } = {},
) {
  return db.package.create({
    data: {
      title: "New Year Night Ride",
      description: "Ring in the new year at sea.",
      adultPrice: 500_000,
      childPrice: 250_000,
      startMinutesIst: 1380, // 23:00 IST
      duration: 210, // back at 02:30 IST on 1 January
      slug: "new-year-night-ride",
      packageCategory: "CUSTOM",
      amenitiesId: base.amenities.id,
      foodMenuId: base.food.id,
      minLeadTimeHours: 2,
      minNewBookingCount: null, // follow the default: 30
      isBookableOnline: overrides.isBookableOnline ?? true,
      onlyScheduledSailings: overrides.onlyScheduledSailings ?? true,
    },
  });
}

function conflictOf(error: unknown): ScheduleConflictError {
  return JSON.parse(
    (error as { message: string }).message,
  ) as ScheduleConflictError;
}

beforeEach(async () => {
  base = await resetDb();
});

describe("scheduling a sailing that crosses midnight", () => {
  it("takes the package's own times and returns the next IST day", async () => {
    const pkg = await makeEventPackage();

    const s = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
    });

    expect(istDayKeyOf(s.startsAt!)).toBe("2026-12-31");
    expect(istMinutesOfInstant(s.startsAt!)).toBe(1380);
    expect(istDayKeyOf(s.endsAt!)).toBe("2027-01-01");
    expect(istMinutesOfInstant(s.endsAt!)).toBe(150);
  });

  it("accepts explicit overnight times as times of day — 23:00 to 02:30", async () => {
    const pkg = await makeEventPackage();

    const s = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
      overrideStartMinutes: 1380,
      overrideEndMinutes: 150,
    });

    expect(s.endsAt!.getTime() - s.startsAt!.getTime()).toBe(210 * 60_000);
  });

  it("still refuses the unwrapped 1590 the dashboard used to send", async () => {
    const pkg = await makeEventPackage();

    await expect(
      caller.admin.schedule.createNewSchedule({
        packageId: pkg.id,
        ScheduleDate: NYE,
        overrideStartMinutes: 1380,
        overrideEndMinutes: 1590,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("an online-bookable CUSTOM package is public", () => {
  it("its sailing is AVAILABLE, not EXCLUSIVE", async () => {
    const pkg = await makeEventPackage();
    const s = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
    });
    expect(s.scheduleStatus).toBe("AVAILABLE");
  });

  it("does not close the date for the other packages", async () => {
    const pkg = await makeEventPackage();
    await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
    });

    const month = await caller.user.getSchedulesByPackageIdAndDate({
      packageId: base.pkg.id,
      date: NYE,
    });
    expect(month.blockedScheduleDateArray).toHaveLength(0);
  });

  it("has a package page", async () => {
    await makeEventPackage();
    const page = await getPackageById({ slug: "new-year-night-ride" });
    expect(page?.title).toBe("New Year Night Ride");
    expect(page?.bookingRule.onlyScheduledSailings).toBe(true);
    // The minimum is irrelevant when no customer can open a sailing.
    expect(page?.bookingRule.minNewBookingCount).toBeNull();
  });

  it("can be booked months ahead, on its sailing", async () => {
    const pkg = await makeEventPackage();
    const s = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
    });

    const res = await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: pkg.id,
        selectedScheduleDate: NYE,
        scheduleId: s.id,
        packageCategory: "CUSTOM",
      }),
    );
    expect(res.scheduleId).toBe(s.id);
  });

  it("is found on its date even without a scheduleId", async () => {
    const pkg = await makeEventPackage();
    const s = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
    });

    const res = await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: pkg.id,
        selectedScheduleDate: NYE,
        packageCategory: "CUSTOM",
      }),
    );
    expect(res.scheduleId).toBe(s.id);
  });

  it("lists its upcoming sailings, soonest first", async () => {
    const pkg = await makeEventPackage();
    const nye = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
    });
    const christmas = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: key("2026-12-25"),
    });

    const upcoming = await caller.user.getUpcomingSailings({
      packageId: pkg.id,
    });
    expect(upcoming.map((u) => u.id)).toEqual([christmas.id, nye.id]);
    expect(upcoming[1].day).toBe("2026-12-31");
  });
});

describe("onlyScheduledSailings", () => {
  it("refuses to open a sailing on any other date, however large the party", async () => {
    const pkg = await makeEventPackage();

    const error = await caller.user
      .createRazorPayIntent(
        bookingInput({
          packageId: pkg.id,
          selectedScheduleDate: RANDOM_EVENING,
          packageCategory: "CUSTOM",
          numOfAdults: 40,
        }),
      )
      .catch((e) => e);

    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(conflictOf(error).message).toMatch(/scheduled dates/);
    expect(await db.schedule.count({ where: { packageId: pkg.id } })).toBe(0);
  });

  it("when off, a large enough party opens a sailing — at the package's own time", async () => {
    const pkg = await makeEventPackage({ onlyScheduledSailings: false });

    const res = await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: pkg.id,
        selectedScheduleDate: RANDOM_EVENING,
        packageCategory: "CUSTOM",
        numOfAdults: 30,
      }),
    );

    const s = await db.schedule.findUniqueOrThrow({
      where: { id: res.scheduleId },
    });
    expect(istMinutesOfInstant(s.startsAt!)).toBe(1380);
    expect(istMinutesOfInstant(s.endsAt!)).toBe(150);
    expect(s.isTimeOverridden).toBe(false);
  });

  it("when off, a party below the minimum still cannot open one", async () => {
    const pkg = await makeEventPackage({ onlyScheduledSailings: false });

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: pkg.id,
          selectedScheduleDate: RANDOM_EVENING,
          packageCategory: "CUSTOM",
          numOfAdults: 2,
        }),
      ),
    ).rejects.toBeTruthy();
    expect(await db.schedule.count({ where: { packageId: pkg.id } })).toBe(0);
  });
});

describe("the enquiry-only CUSTOM package keeps its old behaviour", () => {
  it("its sailings are private and need explicit times", async () => {
    const pkg = await makeEventPackage({ isBookableOnline: false });

    await expect(
      caller.admin.schedule.createNewSchedule({
        packageId: pkg.id,
        ScheduleDate: NYE,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const s = await caller.admin.schedule.createNewSchedule({
      packageId: pkg.id,
      ScheduleDate: NYE,
      overrideStartMinutes: 1380,
      overrideEndMinutes: 150,
    });
    expect(s.scheduleStatus).toBe("EXCLUSIVE");
  });

  it("has no public page and cannot be paid for", async () => {
    const pkg = await makeEventPackage({ isBookableOnline: false });

    expect(await getPackageById({ slug: "new-year-night-ride" })).toBeNull();
    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: pkg.id,
          selectedScheduleDate: NYE,
          packageCategory: "CUSTOM",
        }),
      ),
    ).rejects.toBeTruthy();
  });
});
