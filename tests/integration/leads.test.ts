/**
 * Admin > Leads: abandoned checkouts an admin can call back.
 *
 * What is pinned here:
 *   - only a hold that is OVER is a lead; a live one is a customer mid-payment;
 *   - closing the payment window is recorded, with the bank's reason when the
 *     last attempt failed, and a lapsed hold reads as "left";
 *   - a lead whose customer paid afterwards (same phone in any format, or same
 *     email) moves to Booked by itself, so nobody rings someone who already
 *     paid — and a booking made BEFORE the abandoned one does not count;
 *   - "no answer" is never a dead end: it must schedule the next call, the lead
 *     leaves To call until then and comes back by itself; only a person closes
 *     a lead (not interested, gave up) and every logged call is counted;
 *   - a paid booking cannot be given a follow-up;
 *   - paging is keyset, with no duplicates or gaps across pages.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// AdminProcedure calls the real NextAuth `auth()`; there is no session in a
// test process. Hoisted above the caller import.
vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { db } from "@/db";
import { addDaysToKey, istToday } from "@/lib/datetime";
import { resetDb, type Baseline } from "../helpers/db";
import { makeBooking, makeSchedule, makeUser } from "../helpers/factories";
import { deliverOrderPaid, reserveOrder } from "../helpers/flow";
import { caller } from "../helpers/trpc";
import { razorpayMock } from "../setup/mocks";

let base: Baseline;
const SOON = addDaysToKey(istToday(), 30);
const PAST = () => new Date(Date.now() - 60_000);

beforeEach(async () => {
  base = await resetDb();
  razorpayMock.reset();
});

async function sailing() {
  return makeSchedule({
    day: SOON,
    packageId: base.pkg.id,
    packageStartMinutesIst: base.pkg.startMinutesIst,
    packageDurationMinutes: base.pkg.duration,
  });
}

/** An abandoned checkout for a customer, created now. */
async function lapsedLead(
  scheduleId: string,
  user: { name?: string; email?: string; contact?: string } = {},
) {
  const u = await makeUser(user);
  return makeBooking({
    scheduleId,
    userId: u.id,
    status: "RESERVED",
    holdExpiresAt: PAST(),
    numOfAdults: 4,
  });
}

const list = (filter: "TO_CALL" | "CALL_LATER" | "BOOKED" | "CLOSED" | "ALL") =>
  caller.admin.leads.list({ filter, limit: 50 });

describe("which bookings are leads", () => {
  it("lists a lapsed hold, and not a live one or a paid one", async () => {
    const s = await sailing();
    // Its own phone and email: the factory default is shared with the paid
    // booking below, which would (correctly) read as "booked later".
    const lapsed = await lapsedLead(s.id, {
      name: "Lapsed",
      contact: "9876500099",
      email: "lapsed@test.invalid",
    });
    await makeBooking({ scheduleId: s.id, status: "RESERVED" }); // live hold
    await makeBooking({ scheduleId: s.id }); // CONFIRMED

    const { items } = await list("ALL");
    expect(items.map((i) => i.id)).toEqual([lapsed.id]);
    expect(items[0]).toMatchObject({
      name: "Lapsed",
      numOfAdults: 4,
      state: "TO_CALL",
      holdReleasedAt: null,
      scheduleId: s.id,
    });
  });

  it("records when the payment window was closed, and why the payment failed", async () => {
    const s = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: s.id,
    });
    razorpayMock.fetchPayments.mockResolvedValueOnce({
      entity: "collection",
      count: 2,
      items: [
        { id: "pay_A", status: "failed", created_at: 1, error_description: "Older failure" },
        { id: "pay_B", status: "failed", created_at: 2, error_description: "Payment declined by bank" },
      ] as never,
    });

    await caller.user.releaseCheckoutHold({
      bookingId: held.bookingId,
      orderId: held.orderId,
    });

    const [lead] = (await list("TO_CALL")).items;
    expect(lead.id).toBe(held.bookingId);
    expect(lead.holdReleasedAt).toBeInstanceOf(Date);
    expect(lead.checkoutFailureReason).toBe("Payment declined by bank");
  });
});

describe("booked later", () => {
  it("moves a lead to Booked when the same phone pays afterwards, in any format", async () => {
    const s = await sailing();
    const lead = await lapsedLead(s.id, { contact: "9876500001", email: "a@test.invalid" });
    const sameNumber = await makeUser({ contact: "+91 98765-00001", email: "other@test.invalid" });
    await makeBooking({ scheduleId: s.id, userId: sameNumber.id });

    expect((await list("TO_CALL")).items).toHaveLength(0);
    const booked = (await list("BOOKED")).items;
    expect(booked.map((i) => i.id)).toEqual([lead.id]);
    expect(booked[0].bookedLater).toBe(true);
  });

  it("matches on email when the phone differs", async () => {
    const s = await sailing();
    const lead = await lapsedLead(s.id, { contact: "9876500002", email: "Same@Test.invalid" });
    const sameEmail = await makeUser({ contact: "9000000000", email: "same@test.invalid" });
    await makeBooking({ scheduleId: s.id, userId: sameEmail.id });

    expect((await list("BOOKED")).items.map((i) => i.id)).toEqual([lead.id]);
  });

  it("ignores a booking the customer made BEFORE abandoning this one", async () => {
    const s = await sailing();
    const earlier = await makeUser({ contact: "9876500003", email: "b@test.invalid" });
    const paid = await makeBooking({ scheduleId: s.id, userId: earlier.id });
    await db.booking.update({
      where: { id: paid.id },
      data: { createdAt: new Date(Date.now() - 86_400_000) },
    });
    const lead = await lapsedLead(s.id, { contact: "9876500003", email: "c@test.invalid" });

    expect((await list("TO_CALL")).items.map((i) => i.id)).toEqual([lead.id]);
  });

  it("confirms through the real webhook and stops being a lead", async () => {
    const s = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: s.id,
    });
    await caller.user.releaseCheckoutHold({
      bookingId: held.bookingId,
      orderId: held.orderId,
    });
    expect((await list("ALL")).items).toHaveLength(1);

    await deliverOrderPaid(held);

    expect((await list("ALL")).items).toHaveLength(0);
  });
});

describe("call follow-up", () => {
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000);

  it("no answer schedules the next call: out of To call now, back when it is due", async () => {
    const s = await sailing();
    const lead = await lapsedLead(s.id);

    await caller.admin.leads.update({
      bookingId: lead.id,
      status: "UNREACHABLE",
      followUpAt: inHours(3),
      note: "  Rang twice, voicemail  ",
    });

    expect((await list("TO_CALL")).items).toHaveLength(0);
    const [later] = (await list("CALL_LATER")).items;
    expect(later).toMatchObject({
      id: lead.id,
      state: "CALL_LATER",
      leadStatus: "UNREACHABLE",
      leadNote: "Rang twice, voicemail",
      callAttempts: 1,
    });

    // The time arrives: nothing closed it, it is simply due again.
    await db.booking.update({
      where: { id: lead.id },
      data: { followUpAt: new Date(Date.now() - 60_000) },
    });
    const [due] = (await list("TO_CALL")).items;
    expect(due).toMatchObject({ id: lead.id, state: "TO_CALL", callAttempts: 1 });
    expect((await list("CALL_LATER")).items).toHaveLength(0);
  });

  it("counts every logged call", async () => {
    const s = await sailing();
    const lead = await lapsedLead(s.id);
    for (let i = 0; i < 3; i++) {
      await caller.admin.leads.update({
        bookingId: lead.id,
        status: "UNREACHABLE",
        followUpAt: inHours(1),
        note: null,
      });
    }
    const [row] = (await list("CALL_LATER")).items;
    expect(row.callAttempts).toBe(3);
  });

  it("refuses no answer without a call-back time, or with one in the past", async () => {
    const s = await sailing();
    const lead = await lapsedLead(s.id);

    await expect(
      caller.admin.leads.update({ bookingId: lead.id, status: "UNREACHABLE", note: null }),
    ).rejects.toThrow(/when to call them again/i);
    await expect(
      caller.admin.leads.update({
        bookingId: lead.id,
        status: "CONTACTED",
        followUpAt: new Date(Date.now() - 3_600_000),
        note: null,
      }),
    ).rejects.toThrow(/already passed/i);

    const [row] = (await list("TO_CALL")).items;
    expect(row).toMatchObject({ id: lead.id, callAttempts: 0, leadStatus: null });
  });

  it.each(["NOT_INTERESTED", "GAVE_UP"] as const)(
    "only a person closes a lead: %s",
    async (status) => {
      const s = await sailing();
      const lead = await lapsedLead(s.id);
      await caller.admin.leads.update({
        bookingId: lead.id,
        status,
        // Ignored for a closing outcome: a closed lead is never due again.
        followUpAt: inHours(2),
        note: null,
      });

      const [row] = (await list("CLOSED")).items;
      expect(row).toMatchObject({ id: lead.id, state: "CLOSED", followUpAt: null });
      expect((await list("TO_CALL")).items).toHaveLength(0);
      expect((await list("CALL_LATER")).items).toHaveLength(0);
    },
  );

  it("marked booked goes to Booked; undo puts it back as never called", async () => {
    const s = await sailing();
    const lead = await lapsedLead(s.id);

    await caller.admin.leads.update({ bookingId: lead.id, status: "CONVERTED", note: null });
    expect((await list("BOOKED")).items.map((i) => i.id)).toEqual([lead.id]);

    await caller.admin.leads.update({ bookingId: lead.id, status: null, note: null });
    const [row] = (await list("TO_CALL")).items;
    expect(row).toMatchObject({ id: lead.id, leadStatus: null, followUpAt: null });
    // The undo is not a call.
    expect(row.callAttempts).toBe(1);
  });

  it("refuses a paid booking", async () => {
    const s = await sailing();
    const paid = await makeBooking({ scheduleId: s.id });

    await expect(
      caller.admin.leads.update({ bookingId: paid.id, status: "CONVERTED", note: null }),
    ).rejects.toThrow(/not a lead/i);
  });

  it("counts each queue", async () => {
    const s = await sailing();
    const a = await lapsedLead(s.id, { contact: "9876500010", email: "a1@test.invalid" });
    const b = await lapsedLead(s.id, { contact: "9876500011", email: "a2@test.invalid" });
    await lapsedLead(s.id, { contact: "9876500012", email: "a3@test.invalid" });
    await caller.admin.leads.update({
      bookingId: a.id,
      status: "UNREACHABLE",
      followUpAt: inHours(2),
      note: null,
    });
    await caller.admin.leads.update({ bookingId: b.id, status: "GAVE_UP", note: null });

    await expect(caller.admin.leads.counts()).resolves.toEqual({
      TO_CALL: 1,
      CALL_LATER: 1,
      BOOKED: 0,
      CLOSED: 1,
      ALL: 3,
    });
  });

  it("orders Call later by the next call-back first, across pages", async () => {
    const s = await sailing();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const b = await lapsedLead(s.id, {
        contact: `98765000${40 + i}`,
        email: `c${i}@test.invalid`,
      });
      await caller.admin.leads.update({
        bookingId: b.id,
        status: "UNREACHABLE",
        followUpAt: inHours(3 - i), // the last created is due first
        note: null,
      });
      ids.push(b.id);
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await caller.admin.leads.list({ filter: "CALL_LATER", limit: 2, cursor });
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toEqual([...ids].reverse());
  });
});

describe("paging", () => {
  it("walks every lead once, newest first", async () => {
    const s = await sailing();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const b = await lapsedLead(s.id, {
        contact: `98765000${20 + i}`,
        email: `p${i}@test.invalid`,
      });
      // Distinct, increasing createdAt so the expected order is unambiguous.
      await db.booking.update({
        where: { id: b.id },
        data: { createdAt: new Date(Date.now() - (10 - i) * 60_000) },
      });
      ids.push(b.id);
    }

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await caller.admin.leads.list({ filter: "ALL", limit: 2, cursor });
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);

    expect(seen).toEqual([...ids].reverse());
  });
});
