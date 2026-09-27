/**
 * `admin.packages.updatePackageSettings` when the setting changes whether the
 * package's sailings are PRIVATE (see `isPrivateSailingPackage`).
 *
 * A sailing's status is stamped on the Schedule row when it is created, not
 * re-derived on read. So switching "Bookable online" used to change the package
 * row and nothing else: a New Year package prepared with the switch OFF, its
 * Dec 31 sailing scheduled (EXCLUSIVE), then switched ON to launch, kept that
 * sailing EXCLUSIVE — not bookable, and closing Dec 31 for every other package.
 *
 * Also pins that an EXCLUSIVE package is never "bookable online", from either
 * the create path or the settings path.
 *
 * The clock is pinned (Date only) so "future" and "past" sailings are fixed
 * facts rather than depending on the day the suite runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { db } from "@/db";
import { istInstant } from "@/lib/datetime";
import type { TPackageSettingsValidator } from "@/lib/validators/PackageContentValidator";
import type { TPackageCreateValidator } from "@/lib/validators/PackageContentValidator";
import { caller } from "../helpers/trpc";
import { resetDb, type Baseline } from "../helpers/db";
import { key, makeBooking, makeClosure, makeSchedule } from "../helpers/factories";

const NOW = istInstant(key("2026-11-01"), 12 * 60); // 12:00 IST, 1 Nov 2026
const NYE = key("2026-12-31");
const PAST = key("2026-10-10");

let base: Baseline;

beforeEach(async () => {
  base = await resetDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

async function makeCustomPackage(isBookableOnline: boolean) {
  return db.package.create({
    data: {
      title: "New Year Night Ride",
      description: "Ring in the new year at sea.",
      adultPrice: 500_000,
      childPrice: 250_000,
      startMinutesIst: 1380, // 23:00 IST
      duration: 210,
      slug: "new-year-night-ride",
      packageCategory: "CUSTOM",
      amenitiesId: base.amenities.id,
      foodMenuId: base.food.id,
      isBookableOnline,
      onlyScheduledSailings: true,
    },
  });
}

function sailing(
  pkg: { id: string; startMinutesIst: number | null; duration: number | null },
  day: ReturnType<typeof key>,
  scheduleStatus: "AVAILABLE" | "EXCLUSIVE",
) {
  return makeSchedule({
    day,
    packageId: pkg.id,
    packageStartMinutesIst: pkg.startMinutesIst,
    packageDurationMinutes: pkg.duration,
    scheduleStatus,
  });
}

function settings(
  id: string,
  overrides: Partial<TPackageSettingsValidator> = {},
): TPackageSettingsValidator {
  return {
    id,
    minLeadTimeHours: null,
    minNewBookingCount: null,
    isBookableOnline: true,
    onlyScheduledSailings: true,
    showInCarousel: false,
    showInSpecialSection: false,
    isVisible: true,
    ...overrides,
  };
}

async function statusOf(id: string) {
  return (await db.schedule.findUniqueOrThrow({ where: { id } }))
    .scheduleStatus;
}

describe("switching Bookable online ON (private -> public)", () => {
  it("opens the package's future sailings and leaves past ones alone", async () => {
    const pkg = await makeCustomPackage(false);
    const nye = await sailing(pkg, NYE, "EXCLUSIVE");
    const past = await sailing(pkg, PAST, "EXCLUSIVE");
    // Another package's sailing and a closure must not move.
    const other = await makeSchedule({
      day: key("2026-12-20"),
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
      scheduleStatus: "AVAILABLE",
    });
    const closure = await makeClosure({ day: key("2026-12-05") });

    await caller.admin.packages.updatePackageSettings(
      settings(pkg.id, { isBookableOnline: true }),
    );

    expect(
      (await db.package.findUniqueOrThrow({ where: { id: pkg.id } }))
        .isBookableOnline,
    ).toBe(true);
    expect(await statusOf(nye.id)).toBe("AVAILABLE");
    expect(await statusOf(past.id)).toBe("EXCLUSIVE");
    expect(await statusOf(other.id)).toBe("AVAILABLE");
    expect(await statusOf(closure.id)).toBe("BLOCKED");
  });

  it("does not touch sailings when privacy does not change", async () => {
    const pkg = await makeCustomPackage(false);
    const nye = await sailing(pkg, NYE, "EXCLUSIVE");

    await caller.admin.packages.updatePackageSettings(
      settings(pkg.id, { isBookableOnline: false, isVisible: false }),
    );

    expect(await statusOf(nye.id)).toBe("EXCLUSIVE");
  });
});

describe("switching Bookable online OFF (public -> private)", () => {
  it("makes the package's future sailings exclusive when none hold seats", async () => {
    const pkg = await makeCustomPackage(true);
    const nye = await sailing(pkg, NYE, "AVAILABLE");
    const past = await sailing(pkg, PAST, "AVAILABLE");
    // A settled booking on a PAST sailing is history; it must not block.
    await makeBooking({ scheduleId: past.id, numOfAdults: 4 });
    // A lapsed hold holds nothing.
    await makeBooking({
      scheduleId: nye.id,
      status: "RESERVED",
      holdExpiresAt: new Date(NOW.getTime() - 60_000),
    });

    await caller.admin.packages.updatePackageSettings(
      settings(pkg.id, { isBookableOnline: false }),
    );

    expect(await statusOf(nye.id)).toBe("EXCLUSIVE");
    expect(await statusOf(past.id)).toBe("AVAILABLE");
    expect(
      (await db.package.findUniqueOrThrow({ where: { id: pkg.id } }))
        .isBookableOnline,
    ).toBe(false);
  });

  it.each([
    ["a confirmed booking", { status: "CONFIRMED" as const }],
    [
      "a live reservation hold",
      {
        status: "RESERVED" as const,
        holdExpiresAt: new Date(NOW.getTime() + 10 * 60_000),
      },
    ],
  ])(
    "is refused while a future sailing holds %s, and changes nothing",
    async (_label, booking) => {
      const pkg = await makeCustomPackage(true);
      const nye = await sailing(pkg, NYE, "AVAILABLE");
      await makeBooking({ scheduleId: nye.id, numOfAdults: 2, ...booking });

      await expect(
        caller.admin.packages.updatePackageSettings(
          settings(pkg.id, { isBookableOnline: false, isVisible: false }),
        ),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: expect.stringContaining("2026-12-31"),
      });

      // All-or-nothing: neither the sailing nor ANY package setting moved.
      expect(await statusOf(nye.id)).toBe("AVAILABLE");
      const row = await db.package.findUniqueOrThrow({ where: { id: pkg.id } });
      expect(row.isBookableOnline).toBe(true);
      expect(row.isVisible).toBe(true);
    },
  );
});

describe("EXCLUSIVE packages are never bookable online", () => {
  function createInput(
    overrides: Partial<TPackageCreateValidator> = {},
  ): TPackageCreateValidator {
    return {
      title: "Private Charter",
      slug: "private-charter",
      description: "The whole boat, for your party, at a time you agree with us.",
      packageCategory: "EXCLUSIVE",
      adultPrice: 1500,
      childPrice: 750,
      duration: 120,
      startMinutesIst: 18 * 60,
      isVisible: false,
      showInCarousel: false,
      showInSpecialSection: false,
      ...overrides,
    } as TPackageCreateValidator;
  }

  it("is created with isBookableOnline=false", async () => {
    const res = await caller.admin.packages.create(createInput());
    const row = await db.package.findUniqueOrThrow({ where: { id: res.id } });
    expect(row.isBookableOnline).toBe(false);
  });

  it("other categories are still created bookable online", async () => {
    const res = await caller.admin.packages.create(
      createInput({ packageCategory: "CUSTOM", slug: "custom-one" }),
    );
    const row = await db.package.findUniqueOrThrow({ where: { id: res.id } });
    expect(row.isBookableOnline).toBe(true);
  });

  it("ignores isBookableOnline=true from settings and leaves its sailings exclusive", async () => {
    const res = await caller.admin.packages.create(createInput());
    const pkg = await db.package.findUniqueOrThrow({ where: { id: res.id } });
    const nye = await sailing(pkg, NYE, "EXCLUSIVE");

    await caller.admin.packages.updatePackageSettings(
      settings(pkg.id, { isBookableOnline: true }),
    );

    const row = await db.package.findUniqueOrThrow({ where: { id: pkg.id } });
    expect(row.isBookableOnline).toBe(false);
    expect(await statusOf(nye.id)).toBe("EXCLUSIVE");
  });

  it("a legacy EXCLUSIVE row saved with isBookableOnline=true is corrected on save", async () => {
    const res = await caller.admin.packages.create(createInput());
    // The state every EXCLUSIVE package created before this fix is in.
    await db.package.update({
      where: { id: res.id },
      data: { isBookableOnline: true },
    });
    const nye = await sailing(
      await db.package.findUniqueOrThrow({ where: { id: res.id } }),
      NYE,
      "EXCLUSIVE",
    );

    await caller.admin.packages.updatePackageSettings(
      settings(res.id, { isBookableOnline: true }),
    );

    const row = await db.package.findUniqueOrThrow({ where: { id: res.id } });
    expect(row.isBookableOnline).toBe(false);
    expect(await statusOf(nye.id)).toBe("EXCLUSIVE");
  });

  it("exposes packageCategory to the settings form", async () => {
    const res = await caller.admin.packages.create(createInput());
    const content = await caller.admin.packages.getPackageContent({
      id: res.id,
    });
    expect(content.packageCategory).toBe("EXCLUSIVE");
  });
});
