/**
 * `admin.packages.create`, against a real database.
 *
 * There was no create path at all before this: every package in production came
 * from `prisma/seed.ts`, so "we want a 6am sunrise cruise" meant editing a seed
 * file. The procedure this file covers is the first code in the app that writes
 * a Package row.
 *
 * Two things are worth more than the rest here:
 *
 *   - A package may depart at ANY minute of the IST day. 0 (midnight) is the one
 *     that breaks: it is a legal departure and it is falsy, so any `||` on the
 *     path from the form to the column silently turns it into something else.
 *     `asMinuteOfDay` in src/lib/helpers/scheduleInstants.ts exists for exactly
 *     this, and the two boundary tests below are what keep it honest.
 *   - `Package_startMinutesIst_range` and `Package_duration_range`
 *     (prisma/sql/2026-08-tz/004_contract.sql:20-29) are the database's last
 *     word on those two columns. zod is meant to reject first; when it does not,
 *     the admin must get a sentence rather than a raw SQLSTATE 23514, which is
 *     the failure mode documented in the header of schedule-admin.test.ts.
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
import { dayKeyOfDateColumn, istDayKeyOf, type IstDayKey } from "@/lib/datetime";
import { packageWriteErrorMessage } from "@/server/routers/admin/packages";
import type { TPackageCreateValidator } from "@/lib/validators/PackageContentValidator";
import { caller } from "../helpers/trpc";
import { resetDb, type Baseline } from "../helpers/db";

const key = (s: string) => s as IstDayKey;

/** Minutes from IST midnight, the wire format the dashboard sends. */
const at = (hour: number, minute = 0) => hour * 60 + minute;

let base: Baseline;

beforeEach(async () => {
  // Seeds one package, slug "test-breakfast-cruise", 09:00 IST / 240 min. It is
  // the row the duplicate-slug test collides with.
  base = await resetDb();
});

/**
 * The form's payload, with defaults that pass every rule.
 *
 * `startMinutesIst` is widened back to a plain `number` here. On the validator
 * it is the branded `IstMinutes`, which is the point — only `istMinutesSchema`
 * can mint one, so nothing can reach the column without having been range
 * checked. That brand is also what stops a test from passing 1440 to prove it is
 * rejected, so the overrides type opts out of it deliberately and the cast below
 * is the one place it is bypassed.
 */
type CreateOverrides = Partial<
  Omit<TPackageCreateValidator, "startMinutesIst">
> & { startMinutesIst?: number };

function input(overrides: CreateOverrides = {}): TPackageCreateValidator {
  return {
    title: "Sunrise Cruise",
    slug: "sunrise-cruise",
    description: "An early sailing out of Bolgatty, before the city wakes up.",
    packageCategory: "BREAKFAST",
    // Rupees. The column is paise.
    adultPrice: 1500,
    childPrice: 750,
    duration: 120,
    startMinutesIst: at(9, 30),
    isVisible: false,
    showInCarousel: true,
    showInSpecialSection: false,
    ...overrides,
  } as TPackageCreateValidator;
}

describe("admin.packages.create", () => {
  it("stores where it appears on the home page, from toggles", async () => {
    const res = await caller.admin.packages.create(
      input({ showInCarousel: false, showInSpecialSection: true }),
    );
    const row = await db.package.findUniqueOrThrow({ where: { id: res.id } });
    expect(row.showInCarousel).toBe(false);
    expect(row.showInSpecialSection).toBe(true);
  });

  it("creates a package at an ordinary departure time", async () => {
    const res = await caller.admin.packages.create(input());

    expect(res).toMatchObject({ success: true, slug: "sunrise-cruise" });

    const row = await db.package.findUniqueOrThrow({
      where: { id: res.id },
    });

    expect(row.title).toBe("Sunrise Cruise");
    expect(row.slug).toBe("sunrise-cruise");
    expect(row.packageCategory).toBe("BREAKFAST");
    expect(row.startMinutesIst).toBe(570); // 09:30 IST
    expect(row.duration).toBe(120);
    // Rupees in, paise out — the same conversion updatePackageDetails does.
    expect(row.adultPrice).toBe(150_000);
    expect(row.childPrice).toBe(75_000);
    // Created hidden: nothing is attached to it yet.
    expect(row.isVisible).toBe(false);
    // Booking rules left to the site-wide defaults, to be set on the Settings tab.
    expect(row.minLeadTimeHours).toBeNull();
    expect(row.minNewBookingCount).toBeNull();
    expect(row.isBookableOnline).toBe(true);
  });

  it("creates the rows a package cannot function without", async () => {
    const res = await caller.admin.packages.create(input());

    const row = await db.package.findUniqueOrThrow({
      where: { id: res.id },
      select: {
        amenitiesId: true,
        foodMenuId: true,
        amenities: { select: { items: true } },
        PackageSeo: { select: { seo: true } },
      },
    });

    // `updateAmenityItems` writes through `package.amenitiesId`; without a row
    // here the package could never be given amenities at all.
    expect(row.amenitiesId).toBeTruthy();
    expect(row.amenities.items).toEqual([]);
    // Non-nullable FK.
    expect(row.foodMenuId).toBeTruthy();

    // /package/[slug]'s generateMetadata reads `PackageSeo[0].seo` with no null
    // guard, so a missing pair here is a 500 on the public page, not a missing
    // meta tag.
    expect(row.PackageSeo).toHaveLength(1);
    const seo = row.PackageSeo[0].seo;
    expect(seo.title).toBe("Sunrise Cruise");
    expect(seo.canonicalUrl).toContain("/package/sunrise-cruise");
    // Hidden package, so it must not invite indexing yet.
    expect(seo.metaRobots).toBe("noindex, follow");
  });

  it("writes nothing at all when it refuses", async () => {
    const before = await db.package.count();

    await expect(
      caller.admin.packages.create(input({ slug: "test-breakfast-cruise" })),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // The Amenities/FoodMenu rows are created BEFORE the Package inside the
    // transaction. If the rollback did not hold they would be left orphaned.
    expect(await db.package.count()).toBe(before);
    expect(await db.amenities.count()).toBe(1); // the baseline's, and only it
    expect(await db.foodMenu.count()).toBe(1);
    expect(await db.seo.count()).toBe(0);
  });

  describe("any minute of the day", () => {
    it("accepts a departure at midnight — 0 is legal and falsy", async () => {
      const res = await caller.admin.packages.create(
        input({ slug: "midnight-cruise", startMinutesIst: 0 }),
      );

      const row = await db.package.findUniqueOrThrow({ where: { id: res.id } });
      // Not null, not 540, not undefined: exactly 0. A single `||` anywhere on
      // this path would produce one of the other three.
      expect(row.startMinutesIst).toBe(0);
    });

    it("accepts a departure at 23:59", async () => {
      const res = await caller.admin.packages.create(
        input({ slug: "last-call-cruise", startMinutesIst: 1439 }),
      );

      const row = await db.package.findUniqueOrThrow({ where: { id: res.id } });
      expect(row.startMinutesIst).toBe(1439);
    });

    it("accepts a departure on every hour of the day", async () => {
      for (let hour = 0; hour < 24; hour++) {
        const res = await caller.admin.packages.create(
          input({ slug: `hourly-${hour}`, startMinutesIst: at(hour) }),
        );
        const row = await db.package.findUniqueOrThrow({
          where: { id: res.id },
        });
        expect(row.startMinutesIst).toBe(hour * 60);
      }
      expect(await db.package.count()).toBe(25); // 24 + the baseline
    });
  });

  describe("refusals", () => {
    it("refuses a slug another package already holds", async () => {
      await expect(
        caller.admin.packages.create(input({ slug: "test-breakfast-cruise" })),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // The message names the package holding the slug, so the admin knows
      // which one to go and look at.
      await expect(
        caller.admin.packages.create(input({ slug: "test-breakfast-cruise" })),
      ).rejects.toThrow(/Test Breakfast Cruise/);
    });

    it("refuses a duplicate slug on the second create too", async () => {
      await caller.admin.packages.create(input());
      await expect(
        caller.admin.packages.create(
          input({ title: "A different cruise entirely" }),
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it.each([
      ["past the end of the day", 1440],
      ["a whole day out", 2880],
      ["negative", -1],
      ["not a whole minute", 570.5],
    ])("refuses a departure %s", async (_label, startMinutesIst) => {
      await expect(
        caller.admin.packages.create(
          input({ slug: "out-of-range", startMinutesIst }),
        ),
      ).rejects.toThrow();
      expect(await db.package.count()).toBe(1); // only the baseline
    });

    it.each([
      ["zero-length", 0],
      ["negative", -60],
      ["longer than a day", 1441],
      ["not a whole minute", 90.5],
    ])("refuses a %s duration", async (_label, duration) => {
      await expect(
        caller.admin.packages.create(input({ slug: "bad-duration", duration })),
      ).rejects.toThrow();
      expect(await db.package.count()).toBe(1);
    });

    it("refuses a slug that is not URL-safe", async () => {
      await expect(
        caller.admin.packages.create(input({ slug: "Sunrise Cruise" })),
      ).rejects.toThrow(/lowercase/i);
      await expect(
        caller.admin.packages.create(input({ slug: "sunrise/cruise" })),
      ).rejects.toThrow(/lowercase/i);
    });
  });

  /**
   * The database has the final word on these two columns, and what it says on
   * its own is `new row for relation "Package" violates check constraint
   * "Package_startMinutesIst_range"` wrapped in a Prisma stack — unreadable in a
   * toast.
   *
   * zod rejects both of these long before Postgres sees them (the block above
   * proves it), so the only way to reach the constraint through the app is a bug
   * in the validator. These tests go around zod deliberately, with a raw Prisma
   * write, to prove that IF that happens the admin still gets a sentence.
   */
  describe("database CHECK constraints, surfaced legibly", () => {
    /** A raw Package row, bypassing the procedure and its validator entirely. */
    async function rawCreate(overrides: {
      startMinutesIst?: number;
      duration?: number;
    }) {
      const amenities = await db.amenities.create({ data: {} });
      const food = await db.foodMenu.create({ data: { name: "raw" } });
      return db.package.create({
        data: {
          title: "Straight past zod",
          slug: `raw-${Math.random().toString(36).slice(2, 10)}`,
          description: "Written with a raw Prisma call.",
          packageCategory: "BREAKFAST",
          adultPrice: 100,
          childPrice: 50,
          duration: overrides.duration ?? 120,
          startMinutesIst: overrides.startMinutesIst ?? 540,
          amenitiesId: amenities.id,
          foodMenuId: food.id,
        },
      });
    }

    it("rejects a departure outside 0..1439 at the database", async () => {
      await expect(rawCreate({ startMinutesIst: 1440 })).rejects.toThrow(
        /Package_startMinutesIst_range|23514/,
      );
      await expect(rawCreate({ startMinutesIst: -1 })).rejects.toThrow(
        /Package_startMinutesIst_range|23514/,
      );
    });

    it("rejects a duration outside 1..1440 at the database", async () => {
      await expect(rawCreate({ duration: 0 })).rejects.toThrow(
        /Package_duration_range|23514/,
      );
      await expect(rawCreate({ duration: 1441 })).rejects.toThrow(
        /Package_duration_range|23514/,
      );
    });

    it("turns a startMinutesIst violation into a readable message", async () => {
      const error = await rawCreate({ startMinutesIst: 1440 }).catch((e) => e);

      expect(packageWriteErrorMessage(error)).toBe(
        "Departure time must be a time of day between 00:00 and 23:59 IST.",
      );
    });

    it("turns a duration violation into a readable message", async () => {
      const error = await rawCreate({ duration: 0 }).catch((e) => e);

      expect(packageWriteErrorMessage(error)).toBe(
        "Duration must be between 1 and 1440 minutes (24 hours).",
      );
    });

    /**
     * Also the regression test for how this function reads a Prisma error code.
     *
     * It was written as `error instanceof PrismaClientKnownRequestError &&
     * error.code === "P2002"` first. That branch NEVER FIRED here: the error
     * below arrives with `constructor.name === "PrismaClientKnownRequestError"`
     * and `code === "P2002"`, and `instanceof` on it is false, because
     * `@prisma/client` and `@prisma/client/runtime/library` resolve to separate
     * module instances under this resolver. Reading `.code` structurally is what
     * makes the branch reachable.
     */
    it("turns a duplicate slug into a readable message", async () => {
      const error = await db.package
        .create({
          data: {
            title: "Slug thief",
            // The baseline already holds this one.
            slug: "test-breakfast-cruise",
            description: "Duplicate slug, written raw.",
            packageCategory: "BREAKFAST",
            adultPrice: 100,
            childPrice: 50,
            duration: 120,
            startMinutesIst: 540,
            amenitiesId: base.amenities.id,
            foodMenuId: base.food.id,
          },
        })
        .catch((e) => e);

      expect(packageWriteErrorMessage(error)).toMatch(/slug is already used/i);
    });

    it("leaves an unrelated error alone, so it keeps its 500", () => {
      expect(packageWriteErrorMessage(new Error("socket hang up"))).toBeNull();
      expect(packageWriteErrorMessage("not an error at all")).toBeNull();
    });
  });

  /**
   * The point of the whole feature: a package created here must be a first-class
   * package, not a row that needs fixing up before it can carry a sailing.
   */
  describe("the created package is immediately usable", () => {
    const DAY = key("2026-11-14");

    it("can carry a schedule, and that schedule satisfies Schedule_day_matches_startsAt", async () => {
      const created = await caller.admin.packages.create(
        input({ slug: "usable-cruise", startMinutesIst: at(15, 45) }),
      );

      const schedule = await caller.admin.schedule.createNewSchedule({
        packageId: created.id,
        ScheduleDate: DAY,
        // Null on both: inherit the package's departure and derive the return
        // from its duration. This is the path that matters — it is the package's
        // own numbers reaching the Schedule row.
        overrideStartMinutes: null,
        overrideEndMinutes: null,
      });

      expect(schedule.startsAt).not.toBeNull();
      expect(schedule.endsAt).not.toBeNull();

      // THE invariant the UTC-instants work exists to enforce: the IST calendar
      // day of the instant must equal the `day` column. The CHECK constraint
      // would have refused the row otherwise — this asserts the same thing in
      // the language the app reads it in, and does so under any host TZ.
      expect(istDayKeyOf(schedule.startsAt!)).toBe(
        dayKeyOfDateColumn(schedule.day),
      );
      expect(istDayKeyOf(schedule.startsAt!)).toBe(DAY);

      // 15:45 + 120 = 17:45, same IST day.
      expect(istDayKeyOf(schedule.endsAt!)).toBe(DAY);
      expect(schedule.endsAt!.getTime() - schedule.startsAt!.getTime()).toBe(
        120 * 60_000,
      );
      // It inherited rather than overrode.
      expect(schedule.isTimeOverridden).toBe(false);
    });

    it("carries a midnight departure onto the right IST day", async () => {
      const created = await caller.admin.packages.create(
        input({ slug: "midnight-usable", startMinutesIst: 0, duration: 90 }),
      );

      const schedule = await caller.admin.schedule.createNewSchedule({
        packageId: created.id,
        ScheduleDate: DAY,
        overrideStartMinutes: null,
        overrideEndMinutes: null,
      });

      // The whole reason 0 must not be treated as absent: a midnight departure
      // belongs to the day the admin picked, not to 09:00 on it and not to the
      // day before.
      expect(istDayKeyOf(schedule.startsAt!)).toBe(
        dayKeyOfDateColumn(schedule.day),
      );
      expect(istDayKeyOf(schedule.startsAt!)).toBe(DAY);
      expect(schedule.endsAt!.getTime() - schedule.startsAt!.getTime()).toBe(
        90 * 60_000,
      );
    });

    it("a package created at 23:59 sails into the next IST day and still matches its day column", async () => {
      const created = await caller.admin.packages.create(
        input({ slug: "late-usable", startMinutesIst: 1439, duration: 60 }),
      );

      const schedule = await caller.admin.schedule.createNewSchedule({
        packageId: created.id,
        ScheduleDate: DAY,
        overrideStartMinutes: null,
        overrideEndMinutes: null,
      });

      // `day` follows the DEPARTURE, which is what the constraint checks.
      expect(istDayKeyOf(schedule.startsAt!)).toBe(
        dayKeyOfDateColumn(schedule.day),
      );
      // The return crosses midnight, which is legal and is why `endsAt` is a
      // separate instant rather than a second time-of-day.
      expect(istDayKeyOf(schedule.endsAt!)).toBe(key("2026-11-15"));
    });
  });
});
