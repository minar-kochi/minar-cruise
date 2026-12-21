/**
 * Admin-generated booking links, end to end: generate -> checkout -> order.paid.
 *
 * `BookingLink` had no integration coverage at all before this file. The table
 * was in the truncate list and its CHECK constraint was asserted in
 * harness.test.ts, but nothing anywhere in the suite ever inserted a row — so
 * the one property the whole feature exists for, the price-and-departure
 * SNAPSHOT, was proved by nothing.
 *
 * What is driven here is the real thing throughout: the real tRPC procedures
 * (admin `generate`/`cancel`, public `getByToken`/`createOrder`) and the real
 * webhook route with a genuinely HMAC-signed `order.paid` body.
 *
 * ## The clock
 *
 * `vi.setSystemTime` moves the JS clock ONLY. It does not move the database
 * clock, and `SEAT_CONSUMING_SQL` (src/lib/helpers/seatConsumption.ts) evaluates
 * a RESERVED hold's expiry with Postgres' own `now()` inside the FOR UPDATE
 * transaction. So the clock is faked here only where the decision is computed in
 * JS — `resolveBookingLinkExpiry`, `isBookingLinkExpired`, the generate-time
 * guard at admin/bookingLink.ts:137 — and never to arrange a lapsed hold. The
 * lapsed-hold case below uses `totalBookedSeats`, which filters in Prisma with a
 * JS `now`, and sets `holdExpiresAt` in the real past rather than moving time.
 *
 * `toFake: ["Date"]` only, for the reason booking-cutoff.test.ts records: faking
 * timers wholesale captures the `setTimeout` Prisma uses for connection and
 * transaction timeouts, and the suite hangs instead of failing.
 *
 * ## Expiry is lazy
 *
 * `BOOKING_LINK_STATUS.EXPIRED` is advisory — the schema says so and nothing
 * sweeps it. A link dies because `expiresAt` has passed, evaluated on read. The
 * tests below therefore assert the refusal AND that the row is still ACTIVE
 * afterwards; asserting a swept status would be asserting a feature that does
 * not exist.
 *
 * ## Timezone
 *
 * Every expected value is written either as an absolute UTC instant or as an
 * IST-anchored expression (`istInstant`, `istToday`), both of which are
 * host-zone independent by construction. The zone comes from the environment,
 * never from inside a test, so `make test-matrix` re-running this file under
 * UTC / Pacific/Kiritimati / America/St_Johns is a real proof rather than a
 * repetition. The last describe block is built around the case that actually
 * bites: an IST day the host has not reached yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted above the `caller` import below, so the stub is in place before
// appRouter is constructed. AdminProcedure runs `isAdmin`, which calls the real
// NextAuth `auth()` — there is no session in a test process, and `generate`
// would throw UNAUTHORIZED before reaching the code under test.
vi.mock("@/auth/auth", () => ({
  auth: async () => ({
    user: { id: "admin-test", email: "admin@test.invalid" },
  }),
}));

import { db } from "@/db";
import {
  addDaysToKey,
  dayKeyOfDateColumn,
  istDayKeyOf,
  istInstant,
  istToday,
  type IstDayKey,
} from "@/lib/datetime";
import { computeBookingLinkQuote } from "@/lib/helpers/bookingLink/quote";
import { resetDb, type Baseline } from "../helpers/db";
import { makeBooking, makeSchedule } from "../helpers/factories";
import { deliverOrderPaid, type Reservation } from "../helpers/flow";
import { postWebhook } from "../helpers/webhook";
import { newEventId, orderPaidEvent } from "../fixtures/razorpay";
import { caller } from "../helpers/trpc";
import { mailMock, razorpayMock } from "../setup/mocks";

const key = (s: string) => s as IstDayKey;

/** The baseline package: 09:00 IST, 240 minutes, ₹1000 / ₹500, 5% GST, 2h lead. */
const DEPART_MINUTES = 540;
const DURATION = 240;
const LEAD_MS = 2 * 3_600_000;

/** Far enough out that the 72-hour TTL wins over the departure clamp. */
const DAY = addDaysToKey(istToday(), 30);
/** Close enough that the departure clamp wins over the TTL. */
const SOON = addDaysToKey(istToday(), 1);

const departsOn = (day: IstDayKey) => istInstant(day, DEPART_MINUTES);

let base: Baseline;

beforeEach(async () => {
  base = await resetDb();
  razorpayMock.reset();
  mailMock.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A sailing on `day`, timed by the package — the same rule the app writes. */
function scheduleOn(day: IstDayKey) {
  return makeSchedule({
    day,
    packageId: base.pkg.id,
    packageStartMinutesIst: base.pkg.startMinutesIst,
    packageDurationMinutes: base.pkg.duration,
  });
}

type GenerateInput = Parameters<typeof caller.admin.bookingLink.generate>[0];

/** Create the sailing, then issue a link against it through the real procedure. */
async function generateFor(
  day: IstDayKey,
  overrides: Partial<GenerateInput> = {},
) {
  const schedule = await scheduleOn(day);
  const result = await caller.admin.bookingLink.generate({
    scheduleId: schedule.id,
    paymentType: "ADVANCE",
    ...overrides,
  });
  return { schedule, ...result };
}

/** 2 adults + 1 child, the cart every money assertion below is written against. */
const CART = { numOfAdults: 2, numOfChildren: 1, numOfBaby: 0 };

function checkout(token: string, counts: typeof CART = CART) {
  return caller.user.bookingLink.createOrder({
    token,
    name: "Link Customer",
    email: "link@test.invalid",
    phone: "9876543210",
    recaptchaToken: null,
    ...counts,
  });
}

/** The quote the customer is shown, computed by the production helper. */
function quoteFor(
  paymentType: "ADVANCE" | "FULL" = "ADVANCE",
  counts: typeof CART = CART,
) {
  return computeBookingLinkQuote({
    adultPricePaise: 100_000,
    childPricePaise: 50_000,
    gstRate: 5,
    adultCount: counts.numOfAdults,
    childCount: counts.numOfChildren,
    paymentType,
    advancePercent: 50,
  });
}

/**
 * The shape `deliverOrderPaid` needs, taken off the RECORDED `orders.create`
 * call and the procedure's own return value — never rebuilt — for the reason
 * tests/helpers/flow.ts documents: a fixture that minted its own order id would
 * test nothing but the webhook's refusal.
 */
async function reservationFrom(
  order: Awaited<ReturnType<typeof checkout>>,
): Promise<Reservation> {
  const options = razorpayMock.lastOrderOptions();
  if (!options) throw new Error("createOrder did not create a Razorpay order");
  const booking = await db.booking.findUniqueOrThrow({
    where: { id: order.bookingId },
  });
  return {
    notes: options.notes as Record<string, unknown>,
    amount: options.amount,
    orderId: order.order.id,
    bookingId: order.bookingId,
    scheduleId: booking.scheduleId,
  };
}

// ---------------------------------------------------------------------------
// admin.bookingLink.generate
// ---------------------------------------------------------------------------

describe("admin.bookingLink.generate", () => {
  it("persists a link whose scheduleDay is the requested IST day key", async () => {
    const { link, url } = await generateFor(DAY);

    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });

    /**
     * The assertion admin/bookingLink.ts:66 exists for. `dayKeyOfDateColumn`
     * reads the UTC fields of a `@db.Date`; date-fns `format` read the LOCAL
     * ones and so produced the PREVIOUS day west of UTC — which resolved the
     * link to the wrong sailing. Under TZ=America/St_Johns this line is the
     * whole test.
     */
    expect(dayKeyOfDateColumn(row.scheduleDay)).toBe(DAY);
    // The column itself is UTC midnight, which is what makes the read above work.
    expect(row.scheduleDay.toISOString()).toBe(`${DAY}T00:00:00.000Z`);

    expect(row.status).toBe("ACTIVE");
    expect(row.packageId).toBe(base.pkg.id);
    expect(row.createdBy).toBe("admin-test");
    expect(row.bookingId).toBeNull();
    expect(row.paidAt).toBeNull();
    // 10 chars of cuid2 — not signed, deliberately; see token.ts's header.
    expect(row.token).toMatch(/^[a-z0-9]{10}$/);
    // Built server-side: absoluteUrl() would return a bare path in the browser.
    expect(url).toBe(`http://localhost:3025/book/${row.token}`);
  });

  it("freezes the instants derived from the package's departure and duration", async () => {
    const { link, schedule } = await generateFor(DAY);

    expect(link.scheduleStartsAt).toEqual(istInstant(DAY, DEPART_MINUTES));
    expect(link.scheduleEndsAt).toEqual(
      istInstant(DAY, DEPART_MINUTES + DURATION),
    );
    // The resolved schedule row is the authority when it exists.
    expect(link.scheduleStartsAt).toEqual(schedule.startsAt);
    expect(link.scheduleEndsAt).toEqual(schedule.endsAt);
    // A hint only — the schedule is re-resolved at pay time.
    expect(link.scheduleId).toBe(schedule.id);
  });

  it("stores a day column and a departure that agree in IST", async () => {
    const { link } = await generateFor(DAY);

    // The rule `Schedule_day_matches_startsAt` enforces on Schedule, re-asserted
    // in application code for the table that has no such CHECK of its own.
    expect(istDayKeyOf(link.scheduleStartsAt)).toBe(
      dayKeyOfDateColumn(link.scheduleDay),
    );
  });

  it("expires at now + expiryHours when that falls before the departure cutoff", async () => {
    const schedule = await scheduleOn(DAY);
    const now = new Date(departsOn(DAY).getTime() - 10 * 24 * 3_600_000);

    // JS-only decision: resolveBookingLinkExpiry reads `new Date()`.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);

    const { link, clampedToDeparture } =
      await caller.admin.bookingLink.generate({
        scheduleId: schedule.id,
        paymentType: "ADVANCE",
        expiryHours: 24,
      });

    expect(clampedToDeparture).toBe(false);
    expect(link.expiresAt).toEqual(new Date(now.getTime() + 24 * 3_600_000));
  });

  it("clamps expiry to departure - minLeadTimeHours for a near sailing", async () => {
    const { link, clampedToDeparture } = await generateFor(SOON, {
      expiryHours: 72,
    });

    // A 72-hour TTL on tomorrow's breakfast cruise must die at the package's
    // cutoff, not in three days.
    expect(clampedToDeparture).toBe(true);
    expect(link.expiresAt).toEqual(
      new Date(departsOn(SOON).getTime() - LEAD_MS),
    );
    expect(link.expiresAt.getTime()).toBeLessThan(
      departsOn(SOON).getTime() + 72 * 3_600_000,
    );
  });

  it("refuses to issue a link for a sailing already inside its lead time", async () => {
    const schedule = await scheduleOn(DAY);

    // One hour to go against a two-hour lead: the clamp lands in the past.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(departsOn(DAY).getTime() - 3_600_000));

    await expect(
      caller.admin.bookingLink.generate({
        scheduleId: schedule.id,
        paymentType: "ADVANCE",
        expiryHours: 72,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(await db.bookingLink.count()).toBe(0);
  });

  it("refuses a schedule that does not exist", async () => {
    await expect(
      caller.admin.bookingLink.generate({
        scheduleId: "sch_not_a_row",
        paymentType: "ADVANCE",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(await db.bookingLink.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The snapshot — the reason the feature exists
// ---------------------------------------------------------------------------

describe("the snapshot survives later edits", () => {
  it("keeps the prices and GST rate the admin quoted on the phone", async () => {
    const { link } = await generateFor(DAY);

    await db.package.update({
      where: { id: base.pkg.id },
      data: { adultPrice: 999_900, childPrice: 888_800 },
    });
    await db.taxConfiguration.update({
      where: { id: "singleton" },
      data: { gstRate: 18 },
    });

    const after = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(after.adultPricePaise).toBe(100_000);
    expect(after.childPricePaise).toBe(50_000);
    expect(after.gstRate).toBe(5);

    // The edits really landed — otherwise the freeze above proves nothing.
    const pkg = await db.package.findUniqueOrThrow({
      where: { id: base.pkg.id },
    });
    expect(pkg.adultPrice).toBe(999_900);
    const tax = await db.taxConfiguration.findUniqueOrThrow({
      where: { id: "singleton" },
    });
    expect(tax.gstRate).toBe(18);
  });

  it("keeps the departure when the package's own departure is moved", async () => {
    const { link } = await generateFor(DAY);

    await db.package.update({
      where: { id: base.pkg.id },
      data: { startMinutesIst: 1080, duration: 60 },
    });

    const after = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(after.scheduleStartsAt).toEqual(istInstant(DAY, DEPART_MINUTES));
    expect(after.scheduleEndsAt).toEqual(
      istInstant(DAY, DEPART_MINUTES + DURATION),
    );

    const pkg = await db.package.findUniqueOrThrow({
      where: { id: base.pkg.id },
    });
    expect(pkg.startMinutesIst).toBe(1080);
  });

  it("keeps the departure when the sailing itself is re-timed", async () => {
    const { link, schedule } = await generateFor(DAY);

    // An admin drags the 09:00 sailing to 18:00 after the link has been sent.
    await db.schedule.update({
      where: { id: schedule.id },
      data: {
        startsAt: istInstant(DAY, 1080),
        endsAt: istInstant(DAY, 1200),
        isTimeOverridden: true,
      },
    });

    const after = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(after.scheduleStartsAt).toEqual(istInstant(DAY, DEPART_MINUTES));
    expect(after.scheduleEndsAt).toEqual(
      istInstant(DAY, DEPART_MINUTES + DURATION),
    );
  });

  it("charges the frozen price even after the package is repriced", async () => {
    const { link } = await generateFor(DAY, { paymentType: "ADVANCE" });

    await db.package.update({
      where: { id: base.pkg.id },
      data: { adultPrice: 999_900, childPrice: 888_800 },
    });
    await db.taxConfiguration.update({
      where: { id: "singleton" },
      data: { gstRate: 18 },
    });

    const order = await checkout(link.token);

    // The number agreed on the phone, not the one the package now carries.
    expect(order.quote.payableNowPaise).toBe(quoteFor("ADVANCE").payableNowPaise);
    expect(razorpayMock.lastOrderOptions()?.amount).toBe(
      quoteFor("ADVANCE").payableNowPaise,
    );
  });
});

// ---------------------------------------------------------------------------
// user.bookingLink.getByToken
// ---------------------------------------------------------------------------

describe("user.bookingLink.getByToken", () => {
  it("renders the link without any of its internal fields", async () => {
    const { link } = await generateFor(DAY, {
      prefillName: "Phone Caller",
      prefillAdultCount: 2,
      adminNote: "agreed ₹2,625 on the phone",
    });

    const view = await caller.user.bookingLink.getByToken({
      token: link.token,
    });

    expect(view.token).toBe(link.token);
    expect(view.adultPricePaise).toBe(100_000);
    expect(view.gstRate).toBe(5);
    expect(view.paymentType).toBe("ADVANCE");
    expect(view.advancePercent).toBe(50);
    expect(view.prefill.name).toBe("Phone Caller");
    expect(view.prefill.adultCount).toBe(2);
    expect(view.package.title).toBe("Test Breakfast Cruise");
    // The link is a public URL: the admin note and the ids must not ride along.
    expect(view).not.toHaveProperty("adminNote");
    expect(view).not.toHaveProperty("createdBy");
    expect(view).not.toHaveProperty("id");
  });

  it("counts seats the way the money paths do, ignoring a lapsed hold", async () => {
    const { link, schedule } = await generateFor(DAY);

    // Settled: 8 adults + 2 children = 10 seats.
    await makeBooking({
      scheduleId: schedule.id,
      numOfAdults: 8,
      numOfChildren: 2,
    });
    // A live hold: 5 seats, still consuming.
    await makeBooking({
      scheduleId: schedule.id,
      numOfAdults: 5,
      status: "RESERVED",
      holdExpiresAt: new Date(Date.now() + 15 * 60_000),
    });
    /**
     * A LAPSED hold: 20 seats that must NOT be counted. `totalBookedSeats`
     * filters in Prisma against a JS `now`, so a real past instant is enough —
     * no clock faking, which would not move the database anyway.
     */
    await makeBooking({
      scheduleId: schedule.id,
      numOfAdults: 20,
      status: "RESERVED",
      holdExpiresAt: new Date(Date.now() - 60_000),
    });

    const view = await caller.user.bookingLink.getByToken({
      token: link.token,
    });

    expect(view.seatsLeft).toBe(150 - 10 - 5);
  });

  it("still shows the frozen departure and price after the package is edited", async () => {
    const { link } = await generateFor(DAY);

    await db.package.update({
      where: { id: base.pkg.id },
      data: { startMinutesIst: 1080, duration: 60, adultPrice: 999_900 },
    });

    const view = await caller.user.bookingLink.getByToken({
      token: link.token,
    });

    // The checkout page renders the snapshot, not the live package.
    expect(view.scheduleStartsAt).toEqual(istInstant(DAY, DEPART_MINUTES));
    expect(view.scheduleEndsAt).toEqual(
      istInstant(DAY, DEPART_MINUTES + DURATION),
    );
    expect(view.adultPricePaise).toBe(100_000);
    expect(dayKeyOfDateColumn(view.scheduleDay)).toBe(DAY);
  });

  it("refuses a token that names no link", async () => {
    await expect(
      caller.user.bookingLink.getByToken({ token: "notatoken1" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

// ---------------------------------------------------------------------------
// user.bookingLink.createOrder
// ---------------------------------------------------------------------------

describe("user.bookingLink.createOrder", () => {
  it("holds seats against the existing sailing and records what was quoted", async () => {
    const { link, schedule } = await generateFor(DAY, {
      paymentType: "ADVANCE",
    });
    const quote = quoteFor("ADVANCE");

    const order = await checkout(link.token);

    // 2 x ₹1000 + 1 x ₹500 = ₹2,500 + 5% GST = ₹2,625; a 50% advance is ₹1,313.
    expect(quote.fullTotalPaise).toBe(262_500);
    expect(quote.payableNowPaise).toBe(131_300);
    expect(order.quote.payableNowPaise).toBe(quote.payableNowPaise);
    expect(razorpayMock.lastOrderOptions()?.amount).toBe(quote.payableNowPaise);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: order.bookingId },
    });
    expect(booking.status).toBe("RESERVED");
    expect(booking.razorpayOrderId).toBe(order.order.id);
    // Booking.quotedTotalPaise is what the webhook checks amount_paid against,
    // so for an advance it is the payable-now figure, not the full total.
    expect(booking.quotedTotalPaise).toBe(quote.payableNowPaise);
    expect(booking.holdExpiresAt).not.toBeNull();
    // Re-resolved at pay time, and it must land on the sailing that was sold.
    expect(booking.scheduleId).toBe(schedule.id);
    expect(await db.schedule.count()).toBe(1);

    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(row.reservedBookingId).toBe(order.bookingId);
    expect(row.razorpayOrderId).toBe(order.order.id);
    expect(row.quotedTotalPaise).toBe(quote.fullTotalPaise);
    expect(row.payableNowPaise).toBe(quote.payableNowPaise);
    expect(row.orderAdultCount).toBe(2);
    expect(row.orderChildCount).toBe(1);
    expect(row.orderBabyCount).toBe(0);
    expect(row.orderName).toBe("Link Customer");
    expect(row.orderEmail).toBe("link@test.invalid");
    expect(row.orderPhone).toBe("9876543210");
    // Not consumed until the money actually arrives. `bookingId` is the
    // webhook's column and means "settled"; the reservation is carried by
    // `reservedBookingId` above.
    expect(row.status).toBe("ACTIVE");
    expect(row.paidAt).toBeNull();
    expect(row.bookingId).toBeNull();
  });

  it("charges the whole total for a FULL link", async () => {
    const { link } = await generateFor(DAY, { paymentType: "FULL" });
    const quote = quoteFor("FULL");

    const order = await checkout(link.token);

    expect(quote.payableNowPaise).toBe(262_500);
    expect(quote.balancePaise).toBe(0);
    expect(order.quote.payableNowPaise).toBe(quote.payableNowPaise);
    expect(razorpayMock.lastOrderOptions()?.amount).toBe(262_500);
  });

  it("refuses a cart with no billable guest", async () => {
    const { link } = await generateFor(DAY);

    await expect(
      checkout(link.token, { numOfAdults: 0, numOfChildren: 0, numOfBaby: 1 }),
    ).rejects.toThrow();

    expect(razorpayMock.callCount()).toBe(0);
    expect(await db.booking.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The webhook settles it
// ---------------------------------------------------------------------------

describe("order.paid settles the link", () => {
  it("confirms the booking, marks the link PAID and writes one payment", async () => {
    const { link } = await generateFor(DAY, { paymentType: "ADVANCE" });
    const quote = quoteFor("ADVANCE");

    const order = await checkout(link.token);
    const flow = await deliverOrderPaid(await reservationFrom(order));

    expect(flow.result.status).toBe(200);
    expect(flow.result.body.success).toBe(true);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: order.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");
    // A confirmed booking holds its seats unconditionally.
    expect(booking.holdExpiresAt).toBeNull();

    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(row.status).toBe("PAID");
    expect(row.bookingId).toBe(order.bookingId);
    expect(row.paidAt).not.toBeNull();

    const events = await db.events.findMany();
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("SUCCESS");
    expect(events[0].bookingId).toBe(order.bookingId);

    // Exactly one, and split advance-vs-total from the link's own snapshot:
    // GST is charged on the FULL invoice value even though half is collected
    // offline, because the remainder is part of the same taxable supply.
    const payments = await db.payments.findMany();
    expect(payments).toHaveLength(1);
    expect(payments[0].advancePaid).toBe(quote.payableNowPaise / 100);
    expect(payments[0].totalAmount).toBe(quote.fullTotalPaise / 100);
    expect(payments[0].baseAmount).toBe(2500);
    expect(payments[0].gstAmount).toBe(125);
    expect(payments[0].gstRate).toBe(5);
  });

  it("leaves the link ACTIVE when the delivery cannot be authenticated", async () => {
    const { link } = await generateFor(DAY);
    const order = await checkout(link.token);
    const reservation = await reservationFrom(order);

    const res = await postWebhook(
      orderPaidEvent({
        notes: reservation.notes,
        amountPaid: reservation.amount,
        orderId: reservation.orderId,
      }),
      { eventId: newEventId(), signature: "deadbeef".repeat(8) },
    );

    expect(res.body.success).toBe(false);

    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(row.status).toBe("ACTIVE");
    expect(row.paidAt).toBeNull();
    expect(await db.payments.count()).toBe(0);
    // Nothing settled it: the only writer of `bookingId` is the confirm step,
    // which a delivery we cannot authenticate never reaches.
    expect(row.bookingId).toBeNull();
    // The reservation is still recorded, so a later genuine delivery for this
    // order can still find the link.
    expect(row.reservedBookingId).toBe(order.bookingId);
  });
});

// ---------------------------------------------------------------------------
// Links that are no longer usable
// ---------------------------------------------------------------------------

describe("a link that can no longer be used", () => {
  it("refuses a CANCELLED link with FORBIDDEN", async () => {
    const { link } = await generateFor(DAY);
    await caller.admin.bookingLink.cancel({ id: link.id });

    await expect(
      caller.user.bookingLink.getByToken({ token: link.token }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(checkout(link.token)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    expect(razorpayMock.callCount()).toBe(0);
    expect(await db.booking.count()).toBe(0);
  });

  it("refuses an already-PAID link with CONFLICT", async () => {
    const { link } = await generateFor(DAY);
    const order = await checkout(link.token);
    await deliverOrderPaid(await reservationFrom(order));

    razorpayMock.reset();

    await expect(
      caller.user.bookingLink.getByToken({ token: link.token }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(checkout(link.token)).rejects.toMatchObject({
      code: "CONFLICT",
    });

    // The paid booking is the only one; the refusal wrote nothing.
    expect(razorpayMock.callCount()).toBe(0);
    expect(await db.booking.count()).toBe(1);
  });

  it("refuses a link whose expiresAt has passed, without sweeping it", async () => {
    const { link } = await generateFor(DAY);

    await db.bookingLink.update({
      where: { id: link.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    await expect(
      caller.user.bookingLink.getByToken({ token: link.token }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(checkout(link.token)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    /**
     * Still ACTIVE. Expiry is evaluated lazily against `expiresAt` and nothing
     * sweeps the status — BOOKING_LINK_STATUS.EXPIRED is advisory, exactly as
     * the schema says. Asserting a swept status here would assert a feature
     * that does not exist.
     */
    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(row.status).toBe("ACTIVE");
    expect(await db.booking.count()).toBe(0);
  });

  it("refuses a link whose status was set to EXPIRED by hand", async () => {
    const { link } = await generateFor(DAY);

    await db.bookingLink.update({
      where: { id: link.id },
      data: { status: "EXPIRED" },
    });

    await expect(
      caller.user.bookingLink.getByToken({ token: link.token }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses a link that expires between the page load and the pay press", async () => {
    // The window assertLinkUsable is called twice for: the page's copy is stale
    // by the time the customer presses pay.
    const { link } = await generateFor(SOON, { expiryHours: 72 });

    const view = await caller.user.bookingLink.getByToken({
      token: link.token,
    });
    expect(view.seatsLeft).toBe(150);

    // JS-only: isBookingLinkExpired compares expiresAt to `new Date()`.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(link.expiresAt.getTime() + 1_000));

    await expect(checkout(link.token)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(razorpayMock.callCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// admin.bookingLink.list: the status filter sees lazy expiry
// ---------------------------------------------------------------------------

/**
 * Expiry is lazy (see the file header), so the admin list cannot filter on the
 * stored enum alone. It used to: "Active" listed links whose `expiresAt` had
 * passed (the row badge already said Expired), and "Expired" missed them. The
 * filter and each row's `effectiveStatus` are now computed server-side against
 * ONE `now`, with the same `<=` boundary `isBookingLinkExpired` uses.
 */
describe("admin.bookingLink.list", () => {
  /** One sailing, four links in every state the filter has to tell apart. */
  async function fourLinks() {
    const schedule = await scheduleOn(DAY);
    const issue = () =>
      caller.admin.bookingLink.generate({
        scheduleId: schedule.id,
        paymentType: "ADVANCE",
      });

    const live = (await issue()).link;
    const lapsed = (await issue()).link;
    const swept = (await issue()).link;
    const cancelled = (await issue()).link;

    // Real past instants, not a faked clock: the filter runs in Postgres.
    await db.bookingLink.update({
      where: { id: lapsed.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await db.bookingLink.update({
      where: { id: swept.id },
      data: { status: "EXPIRED" },
    });
    await caller.admin.bookingLink.cancel({ id: cancelled.id });

    // Distinct createdAt, a minute apart: the list pages on createdAt, and four
    // inserts can share a millisecond at TIMESTAMPTZ(3).
    const t0 = Date.now();
    const newestFirst = [live, lapsed, swept, cancelled];
    for (let i = 0; i < newestFirst.length; i++) {
      await db.bookingLink.update({
        where: { id: newestFirst[i]!.id },
        data: { createdAt: new Date(t0 - i * 60_000) },
      });
    }

    return { live, lapsed, swept, cancelled };
  }

  const ids = (items: { id: string }[]) => items.map((i) => i.id).sort();

  it("does not drop a link when the previous page's last one lapses in between", async () => {
    // Three live links, newest first, one page each.
    const schedule = await scheduleOn(DAY);
    const issued = [];
    for (let i = 0; i < 3; i++) {
      issued.push(
        (
          await caller.admin.bookingLink.generate({
            scheduleId: schedule.id,
            paymentType: "ADVANCE",
          })
        ).link,
      );
    }
    const t0 = Date.now();
    for (let i = 0; i < issued.length; i++) {
      await db.bookingLink.update({
        where: { id: issued[i]!.id },
        data: { createdAt: new Date(t0 - i * 60_000) },
      });
    }

    const first = await caller.admin.bookingLink.list({
      status: "ACTIVE",
      limit: 1,
    });
    expect(first.items.map((i) => i.id)).toEqual([issued[0]!.id]);

    // The cursor row lapses before "Load more". Prisma's cursor + skip:1 then
    // skipped the NEXT live link, because the cursor row no longer matched.
    await db.bookingLink.update({
      where: { id: issued[0]!.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    const second = await caller.admin.bookingLink.list({
      status: "ACTIVE",
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items.map((i) => i.id)).toEqual([issued[1]!.id]);
  });

  it("lists only links that can still be paid under Active", async () => {
    const { live, lapsed } = await fourLinks();

    const { items } = await caller.admin.bookingLink.list({ status: "ACTIVE" });

    expect(ids(items)).toEqual([live.id]);
    expect(items[0]?.effectiveStatus).toBe("ACTIVE");

    // Listing never sweeps: the lapsed row is still ACTIVE in the table.
    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: lapsed.id },
    });
    expect(row.status).toBe("ACTIVE");
  });

  it("lists lazily lapsed ACTIVE links under Expired, beside swept ones", async () => {
    const { lapsed, swept } = await fourLinks();

    const { items } = await caller.admin.bookingLink.list({ status: "EXPIRED" });

    expect(ids(items)).toEqual([lapsed.id, swept.id].sort());
    for (const item of items) expect(item.effectiveStatus).toBe("EXPIRED");
    // The stored status is passed through untouched next to the derived one.
    expect(items.find((i) => i.id === lapsed.id)?.status).toBe("ACTIVE");
  });

  it("pages through Expired with the same cursor rules as every filter", async () => {
    const { lapsed, swept } = await fourLinks();

    const first = await caller.admin.bookingLink.list({
      status: "EXPIRED",
      limit: 1,
    });
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeDefined();

    const second = await caller.admin.bookingLink.list({
      status: "EXPIRED",
      limit: 1,
      cursor: first.nextCursor,
    });
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeUndefined();

    expect(ids([...first.items, ...second.items])).toEqual(
      [lapsed.id, swept.id].sort(),
    );
  });

  it("shows every link under All, each with its effective status", async () => {
    const { live, lapsed, swept, cancelled } = await fourLinks();

    const { items } = await caller.admin.bookingLink.list({ status: "ALL" });
    const byId = new Map(items.map((i) => [i.id, i.effectiveStatus]));

    expect(byId.size).toBe(4);
    expect(byId.get(live.id)).toBe("ACTIVE");
    expect(byId.get(lapsed.id)).toBe("EXPIRED");
    expect(byId.get(swept.id)).toBe("EXPIRED");
    expect(byId.get(cancelled.id)).toBe("CANCELLED");
  });

  it("drops a link from Active as soon as its expiresAt has passed", async () => {
    const { live } = await fourLinks();
    await db.bookingLink.update({
      where: { id: live.id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });

    const active = await caller.admin.bookingLink.list({ status: "ACTIVE" });
    expect(active.items).toHaveLength(0);

    const expired = await caller.admin.bookingLink.list({ status: "EXPIRED" });
    expect(expired.items.map((i) => i.id)).toContain(live.id);
  });
});

// ---------------------------------------------------------------------------
// The timezone case
// ---------------------------------------------------------------------------

/**
 * A sailing later TODAY, on an IST day the host has not reached.
 *
 * Every constant here is absolute, so the block asserts the same values in
 * every zone `make test-matrix` runs it under — the zone arrives through the
 * environment and is never read inside a test.
 *
 * TZ_NOW is 2026-11-15T19:30Z. That instant is:
 *
 *   Asia/Kolkata      2026-11-16 01:00   <- the day the business is on
 *   UTC               2026-11-15 19:30
 *   Pacific/Kiritimati 2026-11-16 09:30
 *   America/St_Johns  2026-11-15 16:00
 *
 * so two of the three matrix zones are still on the PREVIOUS calendar day when
 * IST has already rolled over. A day key taken from the host clock, or a
 * `@db.Date` read through local fields, lands on 2026-11-15 — and
 * `resolveSailingForBooking` then refuses the link's own scheduleId with "that
 * departure is not on the date you selected", because `picked.day` no longer
 * equals the day column it derived.
 */
describe("a sailing later today, under whatever zone the runner injected", () => {
  const TZ_NOW = new Date("2026-11-15T19:30:00.000Z");
  const TZ_DAY = key("2026-11-16");
  const TZ_DEPART_MINUTES = 1080; // 18:00 IST, later the same IST day
  const TZ_DEPARTS_AT = new Date("2026-11-16T12:30:00.000Z");
  const TZ_ENDS_AT = new Date("2026-11-16T14:30:00.000Z");

  it("derives the same IST day from that instant in every zone", () => {
    expect(istToday(TZ_NOW)).toBe(TZ_DAY);
    expect(istInstant(TZ_DAY, TZ_DEPART_MINUTES)).toEqual(TZ_DEPARTS_AT);
    expect(istDayKeyOf(TZ_DEPARTS_AT)).toBe(TZ_DAY);
  });

  it("generates, checks out and settles onto one and the same sailing", async () => {
    base = await resetDb({ startMinutesIst: TZ_DEPART_MINUTES, duration: 120 });
    razorpayMock.reset();

    const schedule = await scheduleOn(TZ_DAY);
    expect(schedule.startsAt).toEqual(TZ_DEPARTS_AT);
    expect(dayKeyOfDateColumn(schedule.day)).toBe(TZ_DAY);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TZ_NOW);

    // Today, in the only sense that matters to this business.
    expect(istToday()).toBe(TZ_DAY);

    const { link } = await caller.admin.bookingLink.generate({
      scheduleId: schedule.id,
      paymentType: "ADVANCE",
      expiryHours: 72,
    });

    expect(link.scheduleId).toBe(schedule.id);
    expect(link.scheduleStartsAt).toEqual(TZ_DEPARTS_AT);
    expect(link.scheduleEndsAt).toEqual(TZ_ENDS_AT);
    expect(dayKeyOfDateColumn(link.scheduleDay)).toBe(TZ_DAY);
    expect(link.scheduleDay.toISOString()).toBe("2026-11-16T00:00:00.000Z");
    expect(istDayKeyOf(link.scheduleStartsAt)).toBe(
      dayKeyOfDateColumn(link.scheduleDay),
    );
    // 17 hours to departure, so the 2-hour clamp beats the 72-hour TTL.
    expect(link.expiresAt).toEqual(new Date("2026-11-16T10:30:00.000Z"));

    const view = await caller.user.bookingLink.getByToken({
      token: link.token,
    });
    expect(view.scheduleStartsAt).toEqual(TZ_DEPARTS_AT);

    const order = await checkout(link.token);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: order.bookingId },
    });
    // The pay-time resolution found the SAME sailing rather than opening a
    // second one on the host's yesterday.
    expect(booking.scheduleId).toBe(schedule.id);
    expect(await db.schedule.count()).toBe(1);

    await deliverOrderPaid(await reservationFrom(order));

    const settled = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(settled.status).toBe("PAID");
    expect(settled.bookingId).toBe(order.bookingId);
    expect(settled.paidAt).not.toBeNull();
    // Unmoved by anything that happened after generation.
    expect(settled.scheduleStartsAt).toEqual(TZ_DEPARTS_AT);
    expect(settled.scheduleEndsAt).toEqual(TZ_ENDS_AT);
    expect(dayKeyOfDateColumn(settled.scheduleDay)).toBe(TZ_DAY);

    const confirmed = await db.booking.findUniqueOrThrow({
      where: { id: order.bookingId },
    });
    expect(confirmed.status).toBe("CONFIRMED");
    expect(
      dayKeyOfDateColumn(
        (await db.schedule.findUniqueOrThrow({ where: { id: schedule.id } }))
          .day,
      ),
    ).toBe(TZ_DAY);
  });
});

// ---------------------------------------------------------------------------
// Regression: an abandoned checkout must not brick the link
// ---------------------------------------------------------------------------

/**
 * The defect this block was written against.
 *
 * `reserveBookingAndCreateOrder` used to finish a link checkout with
 *
 *     BookingLink: { connect: { id: bookingLinkId } }
 *
 * from the Booking side. That relation's foreign key lives on `BookingLink`, so
 * the connect wrote `BookingLink.bookingId` at RESERVE time — a column the
 * schema reserves for the order.paid webhook (schema.prisma:247) and that
 * `assertLinkUsable` reads as proof of payment:
 *
 *     if (link.status === "PAID" || link.bookingId) -> CONFLICT
 *
 * So a customer who opened the Razorpay modal and closed it could never use the
 * link again. /book/<token> ITSELF answered "This booking has already been paid
 * for", not merely the pay button. The seats came back when the hold lapsed;
 * the link did not. `reservedBookingId` — the column that exists for exactly
 * this job — was written and read by nothing.
 *
 * The invariant these tests hold in place:
 *
 *   `BookingLink.bookingId` and `BookingLink.paidAt` are written ONCE, by
 *   `confirmPaidBooking`, at settlement. Before that the reservation is carried
 *   by `reservedBookingId`, which is also the webhook's only route back to the
 *   link.
 */
describe("an abandoned checkout leaves the link usable", () => {
  it("writes reservedBookingId at reserve time and bookingId only at settlement", async () => {
    const { link } = await generateFor(DAY);

    const before = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(before.reservedBookingId).toBeNull();
    expect(before.bookingId).toBeNull();
    expect(before.paidAt).toBeNull();

    const order = await checkout(link.token);

    const reserved = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: order.bookingId },
    });
    expect(booking.status).toBe("RESERVED");
    // The association: on reservedBookingId, and ONLY there.
    expect(reserved.reservedBookingId).toBe(order.bookingId);
    expect(reserved.bookingId).toBeNull();
    expect(reserved.paidAt).toBeNull();
    expect(reserved.status).toBe("ACTIVE");

    await deliverOrderPaid(await reservationFrom(order));

    const settled = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(settled.bookingId).toBe(order.bookingId);
    expect(settled.paidAt).not.toBeNull();
    expect(settled.status).toBe("PAID");
  });

  it("still renders /book/<token> after the customer walks away", async () => {
    const { link } = await generateFor(DAY);
    await checkout(link.token);

    // The customer closes the Razorpay modal and reloads the page. This threw
    // CONFLICT "This booking has already been paid for" before the fix.
    const view = await caller.user.bookingLink.getByToken({
      token: link.token,
    });

    expect(view.token).toBe(link.token);
    expect(view.scheduleStartsAt).toEqual(istInstant(DAY, DEPART_MINUTES));
    expect(view.adultPricePaise).toBe(100_000);
    // The abandoned hold is still live, so its seats are still counted.
    expect(view.seatsLeft).toBe(150 - 3);
  });

  it("lets the customer come back and pay on a second attempt", async () => {
    const { link } = await generateFor(DAY);

    const first = await checkout(link.token);
    // Abandoned. Threw CONFLICT before the fix.
    const second = await checkout(link.token);
    expect(second.bookingId).not.toBe(first.bookingId);
    expect(second.order.id).not.toBe(first.order.id);

    const flow = await deliverOrderPaid(await reservationFrom(second));
    expect(flow.result.body.success).toBe(true);

    const settled = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(settled.status).toBe("PAID");
    expect(settled.bookingId).toBe(second.bookingId);
    expect(settled.paidAt).not.toBeNull();

    const paid = await db.booking.findUniqueOrThrow({
      where: { id: second.bookingId },
    });
    expect(paid.status).toBe("CONFIRMED");
    expect(paid.holdExpiresAt).toBeNull();
    expect(await db.payments.count()).toBe(1);
  });

  it("supersedes the abandoned attempt rather than accumulating links", async () => {
    const { link, schedule } = await generateFor(DAY);

    const first = await checkout(link.token);
    const second = await checkout(link.token, {
      numOfAdults: 4,
      numOfChildren: 0,
      numOfBaby: 0,
    });

    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    // One link, one current attempt: the order id, the counts and the
    // reservation all move together to the newest one.
    expect(row.reservedBookingId).toBe(second.bookingId);
    expect(row.razorpayOrderId).toBe(second.order.id);
    expect(row.orderAdultCount).toBe(4);
    expect(row.bookingId).toBeNull();

    /**
     * The superseded hold is NOT deleted. Releasing it here would be the wrong
     * trade: its Razorpay order is still open, and a booking that vanished
     * under a late payment would strand captured money. It lapses lazily
     * instead, exactly like any abandoned checkout — so for the length of the
     * hold window both parties' seats are counted, which errs toward a fuller
     * boat rather than an oversold one.
     */
    const holds = await db.booking.findMany({
      where: { scheduleId: schedule.id },
      orderBy: { createdAt: "asc" },
    });
    expect(holds).toHaveLength(2);
    expect(holds.every((b) => b.status === "RESERVED")).toBe(true);
    expect(holds[0].id).toBe(first.bookingId);

    // And only one of them is the link's — `BookingLink.bookingId` is UNIQUE,
    // so two bookings can never both settle it.
    expect(
      await db.bookingLink.count({
        where: { reservedBookingId: { in: [first.bookingId, second.bookingId] } },
      }),
    ).toBe(1);
  });

  it("refuses a second attempt once the link really has been paid", async () => {
    const { link } = await generateFor(DAY);
    const order = await checkout(link.token);
    await deliverOrderPaid(await reservationFrom(order));

    razorpayMock.reset();

    // The guard still fires — it just needs a real settlement to fire on now.
    await expect(checkout(link.token)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(razorpayMock.callCount()).toBe(0);
    expect(await db.booking.count()).toBe(1);
  });

  it("settles a link whose token was checked out only once, by reservedBookingId alone", async () => {
    /**
     * The webhook's route in. `confirmPaidBooking` no longer joins the
     * `BookingLink` reverse relation — it looks the link up by
     * `reservedBookingId`. Blanking that column must therefore leave the money
     * honoured (booking CONFIRMED, Payments written) while the link is left
     * alone, which is the conservative half of the trade and proves the lookup
     * is really the one being used.
     */
    const { link } = await generateFor(DAY);
    const order = await checkout(link.token);

    await db.bookingLink.update({
      where: { id: link.id },
      data: { reservedBookingId: null },
    });

    const flow = await deliverOrderPaid(await reservationFrom(order));
    expect(flow.result.body.success).toBe(true);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: order.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");
    expect(await db.payments.count()).toBe(1);

    const row = await db.bookingLink.findUniqueOrThrow({
      where: { id: link.id },
    });
    expect(row.status).toBe("ACTIVE");
    expect(row.bookingId).toBeNull();
    expect(row.paidAt).toBeNull();
  });
});
