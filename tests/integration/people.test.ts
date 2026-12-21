/**
 * Admin > Customers: one row per person, filters, and the hand-off to Leads.
 *
 * What is pinned here:
 *   - records are combined by phone (any format) OR email, transitively, and an
 *     identifier shared by many different people is never used to combine;
 *   - segments: never booked / sailed / repeat (distinct days) / trip booked;
 *   - the filters staff use: search, cruise type, group, month, callable;
 *   - adding to the call list puts the person in Leads > To call as a
 *     CALL_LIST lead, skips anyone already being worked, and that lead takes
 *     the same call-back flow as an abandoned checkout.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { db } from "@/db";
import { addDaysToKey, istToday, monthOfKey, type IstDayKey } from "@/lib/datetime";
import { resetDb, type Baseline } from "../helpers/db";
import { makeBooking, makeSchedule, makeUser } from "../helpers/factories";
import { caller } from "../helpers/trpc";

let base: Baseline;

beforeEach(async () => {
  base = await resetDb();
});

async function sailingOn(day: IstDayKey) {
  return makeSchedule({
    day,
    packageId: base.pkg.id,
    packageStartMinutesIst: base.pkg.startMinutesIst,
    packageDurationMinutes: base.pkg.duration,
  });
}

const PAST_A = addDaysToKey(istToday(), -40);
const PAST_B = addDaysToKey(istToday(), -400);
const FUTURE = addDaysToKey(istToday(), 30);

const list = (filters: Record<string, unknown> = {}, sort?: "RECENT" | "SPENT" | "TRIPS" | "PARTY") =>
  caller.admin.people.list({ filters: { segment: "ALL", ...filters } as never, sort, limit: 100 });

describe("combining records into people", () => {
  it("joins records that share a phone in any format, or an email, transitively", async () => {
    const s = await sailingOn(PAST_A);
    const a = await makeUser({ name: "Asha", contact: "9876511111", email: "asha@test.invalid" });
    const b = await makeUser({ name: "Asha K", contact: "+91 98765-11111", email: "asha.k@test.invalid" });
    const c = await makeUser({ name: "A K", contact: "9000000001", email: "ASHA.K@test.invalid" });
    await makeBooking({ scheduleId: s.id, userId: c.id, numOfAdults: 2 });

    // Found by either phone format, as one person.
    const { items } = await list({ q: "98765 11111" });
    expect(items).toHaveLength(1);
    expect(items[0].trips).toBe(1);
    expect(items[0].key).toBe([a.id, b.id, c.id].sort()[0]);
    // Lists stay lean; the profile carries every record behind the person.
    expect(items[0]).not.toHaveProperty("userIds");
    const { person } = await caller.admin.people.get({ key: items[0].key });
    expect(person.userIds.sort()).toEqual([a.id, b.id, c.id].sort());
  });

  it("never joins on an email shared by more than three different phones", async () => {
    for (let i = 0; i < 4; i++) {
      await makeUser({ name: `Walk-in ${i}`, contact: `90000000${10 + i}`, email: "office@test.invalid" });
    }
    const { items } = await list();
    expect(items.filter((p) => p.name.startsWith("Walk-in"))).toHaveLength(4);
  });
});

describe("segments and filters", () => {
  async function arrange() {
    const past = await sailingOn(PAST_A);
    const older = await sailingOn(PAST_B);
    const future = await sailingOn(FUTURE);

    const dropped = await makeUser({ name: "Dropped", contact: "9111100001", email: "d@test.invalid" });
    const once = await makeUser({ name: "Once", contact: "9111100002", email: "o@test.invalid" });
    await makeBooking({ scheduleId: past.id, userId: once.id, numOfAdults: 2, totalAmount: 2100 });
    const repeat = await makeUser({ name: "Repeat", contact: "9111100003", email: "r@test.invalid" });
    await makeBooking({ scheduleId: past.id, userId: repeat.id, numOfAdults: 12, totalAmount: 12600 });
    await makeBooking({ scheduleId: older.id, userId: repeat.id, numOfAdults: 3, numOfChildren: 1 });
    const upcoming = await makeUser({ name: "Upcoming", contact: "", email: "u@test.invalid" });
    await makeBooking({ scheduleId: future.id, userId: upcoming.id });
    return { dropped, once, repeat, upcoming };
  }

  it("puts each person in the right segment and counts the tabs", async () => {
    await arrange();
    const { items, counts } = await list();
    const seg = Object.fromEntries(items.map((p) => [p.name, p.segment]));
    expect(seg).toMatchObject({
      Dropped: "DROPPED",
      Once: "SAILED",
      Repeat: "REPEAT",
      Upcoming: "UPCOMING",
    });
    expect(counts).toMatchObject({ ALL: 4, DROPPED: 1, SAILED: 2, REPEAT: 1, UPCOMING: 1 });
  });

  it("filters by group, month, callable and search", async () => {
    await arrange();
    const names = async (f: Record<string, unknown>) => (await list(f)).items.map((p) => p.name).sort();

    expect(await names({ group: "GROUP" })).toEqual(["Repeat"]);
    expect(await names({ group: "FAMILY" })).toEqual(["Repeat"]);
    expect(await names({ group: "COUPLE" })).toEqual(["Once"]);
    expect(await names({ sailMonth: monthOfKey(PAST_A), segment: "SAILED" })).toEqual(["Once", "Repeat"]);
    expect(await names({ callableOnly: true })).not.toContain("Upcoming");
    expect(await names({ q: "11100002" })).toEqual(["Once"]);
    expect(await names({ q: "r@test" })).toEqual(["Repeat"]);
    expect(await names({ categories: [base.pkg.packageCategory], segment: "SAILED" })).toEqual(["Once", "Repeat"]);
    expect(await names({ lastSailed: "WITHIN_6M" })).toEqual(["Once", "Repeat"]);
  });

  it("sorts by money spent", async () => {
    await arrange();
    const { items } = await list({ segment: "SAILED" }, "SPENT");
    expect(items.map((p) => p.name)).toEqual(["Repeat", "Once"]);
  });
});

describe("package filter", () => {
  it("finds people by the package they took, and lists packages by head count", async () => {
    // A second package, at a different time so its sailing does not overlap.
    const dinner = await db.package.create({
      data: {
        title: "Test Dinner Cruise",
        description: "Second package for the package filter.",
        adultPrice: 100_000,
        childPrice: 50_000,
        duration: 120,
        startMinutesIst: 1200,
        slug: "test-dinner-cruise",
        packageCategory: "DINNER",
        amenitiesId: base.amenities.id,
        foodMenuId: base.food.id,
        minLeadTimeHours: 2,
        minNewBookingCount: 0,
        isBookableOnline: true,
      },
    });
    const breakfastSailing = await sailingOn(PAST_A);
    const dinnerSailing = await makeSchedule({
      day: PAST_A,
      packageId: dinner.id,
      packageStartMinutesIst: 1200,
      packageDurationMinutes: 120,
    });

    const both = await makeUser({ name: "Both", contact: "9444400001", email: "both@test.invalid" });
    await makeBooking({ scheduleId: breakfastSailing.id, userId: both.id });
    await makeBooking({ scheduleId: dinnerSailing.id, userId: both.id });
    const dinnerOnly = await makeUser({ name: "DinnerOnly", contact: "9444400002", email: "do@test.invalid" });
    await makeBooking({ scheduleId: dinnerSailing.id, userId: dinnerOnly.id });
    // Tried the dinner cruise and never paid: not "took" it.
    const tried = await makeUser({ name: "Tried", contact: "9444400003", email: "t@test.invalid" });
    await makeBooking({ scheduleId: dinnerSailing.id, userId: tried.id, status: "RESERVED", holdExpiresAt: new Date(Date.now() - 60_000) });

    const names = async (packageIds: string[]) =>
      (await list({ packageIds })).items.map((p) => p.name).sort();
    expect(await names([dinner.id])).toEqual(["Both", "DinnerOnly"]);
    expect(await names([base.pkg.id])).toEqual(["Both"]);
    expect(await names([base.pkg.id, dinner.id])).toEqual(["Both", "DinnerOnly"]);

    const [row] = (await list({ q: "9444400001" })).items;
    expect(row.packages).toEqual(["Test Breakfast Cruise", "Test Dinner Cruise"]);

    await expect(caller.admin.people.packages()).resolves.toEqual([
      { id: dinner.id, title: "Test Dinner Cruise", category: "DINNER", people: 2 },
      { id: base.pkg.id, title: "Test Breakfast Cruise", category: "BREAKFAST", people: 1 },
    ]);

    // A type on its own matches the whole type.
    expect((await list({ categories: ["DINNER"] })).items.map((p) => p.name).sort()).toEqual([
      "Both",
      "DinnerOnly",
    ]);
    // Picked packages decide the match; a stale type alongside them does not
    // turn it into "took Dinner cruise AND a Breakfast one".
    expect(
      (await list({ categories: ["BREAKFAST"], packageIds: [dinner.id] })).items
        .map((p) => p.name)
        .sort(),
    ).toEqual(["Both", "DinnerOnly"]);
  });
});

describe("the call list", () => {
  it("adds a person to Leads > To call, once", async () => {
    const u = await makeUser({ name: "Dropped", contact: "9222200001", email: "d2@test.invalid" });
    const [person] = (await list()).items;

    await expect(
      caller.admin.people.addToCallList({ keys: [person.key], reason: "Tried to book in March" }),
    ).resolves.toEqual({ added: 1, skipped: 0 });
    await expect(
      caller.admin.people.addToCallList({ keys: [person.key] }),
    ).resolves.toEqual({ added: 0, skipped: 1 });

    const [lead] = (await caller.admin.leads.list({ filter: "TO_CALL", limit: 50 })).items;
    expect(lead).toMatchObject({
      kind: "CALL_LIST",
      source: "DROPPED_OUT",
      reason: "Tried to book in March",
      name: "Dropped",
      contact: "9222200001",
      state: "TO_CALL",
    });
    const entry = await db.callListEntry.findFirstOrThrow({ where: { userId: u.id } });
    expect(entry.createdBy).toBe("admin-test");

    const [after] = (await list()).items;
    expect(after.onCallList).toBe(true);
    expect((await list({ hideOnCallList: true })).items).toHaveLength(0);
  });

  it("takes the same call-back flow as an abandoned checkout", async () => {
    await makeUser({ name: "Past", contact: "9222200002", email: "p@test.invalid" });
    const [person] = (await list()).items;
    await caller.admin.people.addToCallList({ keys: [person.key] });
    const [lead] = (await caller.admin.leads.list({ filter: "TO_CALL", limit: 50 })).items;

    await caller.admin.leads.update({
      bookingId: lead.id,
      kind: "CALL_LIST",
      status: "UNREACHABLE",
      followUpAt: new Date(Date.now() + 3_600_000),
      note: "Voicemail",
    });

    const [later] = (await caller.admin.leads.list({ filter: "CALL_LATER", limit: 50 })).items;
    expect(later).toMatchObject({ id: lead.id, kind: "CALL_LIST", callAttempts: 1, leadNote: "Voicemail" });
    // Still "on the call list" while it is being worked.
    expect((await list()).items[0].onCallList).toBe(true);

    await caller.admin.leads.update({ bookingId: lead.id, kind: "CALL_LIST", status: "GAVE_UP", note: null });
    expect((await list()).items[0].onCallList).toBe(false);
  });

  it("marks a past customer as such, and they leave the queue when they book again", async () => {
    const past = await sailingOn(PAST_A);
    const u = await makeUser({ name: "Back", contact: "9222200003", email: "b@test.invalid" });
    await makeBooking({ scheduleId: past.id, userId: u.id });
    const [person] = (await list()).items;
    await caller.admin.people.addToCallList({ keys: [person.key] });

    const [lead] = (await caller.admin.leads.list({ filter: "TO_CALL", limit: 50 })).items;
    expect(lead.source).toBe("PAST_CUSTOMER");

    // They book again, under a new record with the same phone.
    const future = await sailingOn(FUTURE);
    const again = await makeUser({ name: "Back", contact: "+919222200003", email: "new@test.invalid" });
    await makeBooking({ scheduleId: future.id, userId: again.id });

    expect((await caller.admin.leads.list({ filter: "TO_CALL", limit: 50 })).items).toHaveLength(0);
    expect((await caller.admin.leads.list({ filter: "BOOKED", limit: 50 })).items.map((l) => l.id)).toEqual([lead.id]);
  });

  it("adds everyone matching a filter, and counts each kind of lead", async () => {
    for (let i = 0; i < 3; i++) {
      await makeUser({ name: `D${i}`, contact: `93333000${10 + i}`, email: `d${i}@test.invalid` });
    }
    await expect(
      caller.admin.people.addToCallList({
        filters: { segment: "DROPPED", callableOnly: true, hideOnCallList: false },
        reason: "Dropped out",
      }),
    ).resolves.toEqual({ added: 3, skipped: 0 });

    await expect(caller.admin.leads.counts({ kind: "CALL_LIST" })).resolves.toMatchObject({ TO_CALL: 3, ALL: 3 });
    await expect(caller.admin.leads.counts({ kind: "CHECKOUT" })).resolves.toMatchObject({ ALL: 0 });
  });
});
