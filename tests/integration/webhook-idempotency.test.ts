/**
 * Webhook idempotency — the state machine in
 * src/app/api/webhook/v2/razorpay/existing-event.ts.
 *
 * Razorpay retries a delivery until it gets a 2xx, and it can also deliver the
 * same event more than once on its own. The `Events` table keyed by
 * `x-razorpay-event-id` is what stops that becoming two bookings for one
 * payment, so every branch of it is worth pinning down.
 *
 * 2026-08-decouple-slots moved what "twice" would even mean. The booking is
 * written RESERVED before the order exists, so a duplicate delivery can no
 * longer create a second booking out of the notes — the worst it can do is
 * settle the same one twice. `confirmPaidBooking` returns early on a booking
 * that is already CONFIRMED for exactly that reason, and that early return is
 * now the last line of defence rather than a `Booking.id` primary-key collision.
 *
 * The "stuck event" branches are driven by writing a real past timestamp into
 * `lastProcessingAttempt` rather than by faking the clock — `isOlderThan` reads
 * `new Date()` deep inside the request, and moving the database's data is both
 * closer to what actually happens and safe around Prisma's own timers.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { addDaysToKey, istToday } from "@/lib/datetime";
import { MAX_EVENT_RETRY_WEBHOOK_COUNT } from "@/constants/config";
import { resetDb, type Baseline } from "../helpers/db";
import { makeSchedule } from "../helpers/factories";
import { deliverOrderPaid, payFor, redeliver, reserveOrder } from "../helpers/flow";
import { postWebhook } from "../helpers/webhook";
import { newEventId, orderPaidEvent } from "../fixtures/razorpay";
import { mailMock, razorpayMock } from "../setup/mocks";

let base: Baseline;
const DAY = addDaysToKey(istToday(), 30);

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

/**
 * Notes the handler cannot resolve to a booking.
 *
 * Used wherever a delivery must reach the route but must not be allowed to
 * confirm anything — the point of those tests is which branch of the state
 * machine answers, not what the handler does afterwards.
 */
const unresolvableNotes = { note: "not a shape this route knows" };

beforeEach(async () => {
  base = await resetDb();
  razorpayMock.reset();
  mailMock.reset();
  await makeSchedule({
    day: DAY,
    packageId: base.pkg.id,
    packageStartMinutesIst: base.pkg.startMinutesIst,
    packageDurationMinutes: base.pkg.duration,
  });
});

/** Holds seats and creates the order for DAY, without delivering a webhook. */
function reserveOnly() {
  return reserveOrder({ packageId: base.pkg.id, selectedScheduleDate: DAY });
}

describe("a repeated delivery of a completed event", () => {
  it("returns 200 and confirms exactly one booking", async () => {
    const flow = await payFor({ packageId: base.pkg.id, selectedScheduleDate: DAY });
    expect(await db.booking.count()).toBe(1);
    expect(await db.payments.count()).toBe(1);

    const again = await redeliver(flow);

    expect(again.status).toBe(200);
    expect(again.body.success).toBe(true);
    expect(await db.booking.count()).toBe(1);
    // The assertion that actually bites now. A second Payments row is the shape
    // a double-settle would take, since the Booking row already existed and
    // could not be duplicated.
    expect(await db.payments.count()).toBe(1);
  });

  it("stays at one booking however many times it is redelivered", async () => {
    const flow = await payFor({ packageId: base.pkg.id, selectedScheduleDate: DAY });

    for (let i = 0; i < 5; i++) {
      const res = await redeliver(flow);
      expect(res.status).toBe(200);
    }

    expect(await db.booking.count()).toBe(1);
    expect(await db.payments.count()).toBe(1);
    const events = await db.events.findMany({ where: { eventId: flow.eventId } });
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("SUCCESS");
  });

  it("confirming an already-confirmed booking is a no-op, not an error", async () => {
    /**
     * The redeliveries above never reach the handler — `processEvent` answers
     * SUCCESS from the Events row and returns before dispatch. This drives the
     * guard INSIDE `confirmPaidBooking` instead, with a second event id for the
     * same order, which is the only way a redelivery gets past the idempotency
     * key at all.
     *
     * It must come back 200/success rather than raising: the outcome the caller
     * wanted is already true, and a failure here would climb the retry ladder to
     * an escalation about a booking that is perfectly fine.
     */
    const reservation = await reserveOnly();

    const first = await deliverOrderPaid(reservation);
    const second = await deliverOrderPaid(reservation);

    expect(first.result.body.success).toBe(true);
    expect(second.result.status).toBe(200);
    expect(second.result.body.success).toBe(true);

    expect(await db.booking.count()).toBe(1);
    expect(await db.payments.count()).toBe(1);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
      include: { payment: true },
    });
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.payment).not.toBeNull();
  });
});

describe("a delivery arriving while the first is still in flight", () => {
  it("returns 202 and writes nothing", async () => {
    const eventId = newEventId();
    // A row the first delivery would have written moments ago.
    await db.events.create({
      data: {
        eventId,
        status: "PROCESSING",
        FailedCount: 0,
        description: "Processing Booking information",
        lastProcessingAttempt: minutesAgo(1),
      },
    });

    const res = await postWebhook(orderPaidEvent({ notes: unresolvableNotes }), {
      eventId,
    });

    // 202 Accepted: "I have this, it is in progress, do not send it again yet."
    expect(res.status).toBe(202);
    expect(await db.booking.count()).toBe(0);
  });

  it("retries once the in-flight attempt is older than four minutes", async () => {
    const eventId = newEventId();
    await db.events.create({
      data: {
        eventId,
        status: "PROCESSING",
        FailedCount: 0,
        description: "Processing Booking information",
        // Past FOUR_MINUTE: the first attempt died without finishing, so the
        // work is safe to pick up again.
        lastProcessingAttempt: minutesAgo(5),
      },
    });

    const reservation = await reserveOnly();
    const flow = await deliverOrderPaid(reservation, { eventId });

    expect(flow.result.status).toBe(200);
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");
  });

  it("the four-minute boundary is what decides between 202 and a retry", async () => {
    const stuck = newEventId();
    await db.events.create({
      data: {
        eventId: stuck,
        status: "PROCESSING",
        FailedCount: 0,
        lastProcessingAttempt: minutesAgo(3),
      },
    });
    const fresh = await postWebhook(orderPaidEvent({ notes: unresolvableNotes }), {
      eventId: stuck,
    });
    expect(fresh.status).toBe(202);

    await db.events.updateMany({
      where: { eventId: stuck },
      data: { lastProcessingAttempt: minutesAgo(5) },
    });
    const stale = await postWebhook(orderPaidEvent({ notes: unresolvableNotes }), {
      eventId: stuck,
    });
    // Now it is picked up again — and the unknown notes shape sends it down the
    // UNKNOWN_NOTES_EVENT path rather than leaving it parked at 202.
    expect(stale.status).not.toBe(202);
  });
});

describe("a repeatedly failing event", () => {
  it("is retried while its failure count is under the ceiling", async () => {
    const eventId = newEventId();
    await db.events.create({
      data: {
        eventId,
        status: "FAILED",
        FailedCount: 1,
        lastProcessingAttempt: minutesAgo(10),
      },
    });

    const reservation = await reserveOnly();
    const flow = await deliverOrderPaid(reservation, { eventId });

    expect(flow.result.status).toBe(200);
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");

    const row = await db.events.findFirstOrThrow({ where: { eventId } });
    expect(row.FailedCount).toBe(2); // incremented on the way into the retry
  });

  it("gives up and alerts a human once the ceiling is reached", async () => {
    const eventId = newEventId();
    await db.events.create({
      data: {
        eventId,
        status: "FAILED",
        FailedCount: MAX_EVENT_RETRY_WEBHOOK_COUNT,
        lastProcessingAttempt: minutesAgo(10),
      },
    });

    const res = await postWebhook(orderPaidEvent({ notes: unresolvableNotes }), {
      eventId,
    });

    // 200 so Razorpay stops retrying; a person now has to deal with it, because
    // the customer's money has already been taken.
    expect(res.status).toBe(200);
    expect(await db.booking.count()).toBe(0);
    expect(mailMock.subjects().join(" ")).toMatch(/Unprocessable Event/i);
  });
});

describe("two deliveries of the same event racing each other", () => {
  /**
   * This block used to open with a test called "still produces one booking,
   * saved by the Booking primary key": two DISTINCT event ids for one order, the
   * case the idempotency key structurally cannot help with, where the second
   * transaction collided on `Booking.id` because the cuid was minted at order
   * time and carried in the notes.
   *
   * That defence is gone, and so is the need for it in that form. The Booking
   * row now exists before either delivery arrives, so nothing can insert it
   * twice; what a second delivery could do is settle it twice, and the
   * already-CONFIRMED early return in `confirmPaidBooking` is what stops that
   * (covered in "a repeated delivery of a completed event" above).
   *
   * What remains here is the same-event-id case, which `Events.eventId` being
   * `@unique` closes properly — it used to be only `@@index`ed, so two
   * concurrent deliveries both read nothing and both inserted, and the table
   * that exists to make redelivery safe did not.
   */
  it("the database refuses two rows sharing one idempotency key", async () => {
    // Asserted against the schema directly, NOT by racing two deliveries.
    //
    // An earlier version of this test posted both webhooks under one eventId and
    // expected two rows back. That is a race outcome, not an invariant:
    // `Promise.all` does not guarantee both handlers reach `findFirst` before
    // either insert lands, so when the first delivery happened to finish first
    // the second took the duplicate branch and the count stayed at 1. It failed
    // roughly two runs in three.
    //
    // What the test pins is a schema fact — `Events.eventId` is `@unique` — and
    // a schema fact can be asserted without a race. P2002 here IS the closed
    // gap: the second insert cannot land, so idempotency no longer rests on
    // anything further downstream.
    const eventId = newEventId();

    await expect(
      db.events.createMany({
        data: [
          { eventId, FailedCount: 0, status: "PROCESSING" },
          { eventId, FailedCount: 0, status: "PROCESSING" },
        ],
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    expect(await db.events.findMany({ where: { eventId } })).toHaveLength(0);
  });

  it("a redelivered event never produces a second payment", async () => {
    // The invariant that DOES hold under a race, kept separate from the schema
    // fact above so a failure here means a real regression rather than a
    // scheduling accident.
    const eventId = newEventId();
    const reservation = await reserveOnly();
    const event = orderPaidEvent({
      notes: reservation.notes,
      amountPaid: reservation.amount,
      orderId: reservation.orderId,
    });

    await Promise.all([
      postWebhook(event, { eventId }),
      postWebhook(event, { eventId }),
    ]);

    expect(await db.booking.count()).toBe(1);
    expect(await db.payments.count()).toBe(1);
    // Exactly one now, not "at least one": the unique constraint is what makes
    // this an equality rather than a lower bound.
    expect(await db.events.findMany({ where: { eventId } })).toHaveLength(1);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");
  });
});

describe("an event type the route does not handle", () => {
  /**
   * The Events row is created BEFORE `body.event` is inspected, and only
   * "order.paid" is dispatched. Every other subscribed event therefore used to
   * park a row at PROCESSING for good — indistinguishable from a genuinely stuck
   * `order.paid`, and never reaped, because `cleanupOldSuccessfulEvents` only
   * removes SUCCESS rows.
   *
   * IGNORED is terminal and self-describing: authentic, recorded, deliberately
   * not acted on. Recording rather than short-circuiting before the row is
   * written keeps the audit trail of what Razorpay actually sent, which is the
   * only evidence available when a subscription is misconfigured.
   */
  it("marks the event IGNORED and keeps the audit trail", async () => {
    const eventId = newEventId();
    const reservation = await reserveOnly();
    const event = {
      ...orderPaidEvent({
        notes: reservation.notes,
        amountPaid: reservation.amount,
        orderId: reservation.orderId,
      }),
      event: "payment.failed",
    };

    const res = await postWebhook(event, { eventId });

    expect(res.status).toBe(200);
    const row = await db.events.findFirstOrThrow({ where: { eventId } });
    expect(row.status).toBe("IGNORED");
    // Says WHICH type, so a wrongly-subscribed event is diagnosable from the row.
    expect(row.description).toMatch(/payment\.failed/);
    // The delivery is still preserved for forensics.
    expect(row.payload).not.toBeNull();

    // Notes that WOULD have confirmed a real booking, on an event type this
    // route does not dispatch: the reservation is left exactly as it was.
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(booking.status).toBe("RESERVED");
    expect(await db.payments.count()).toBe(0);
  });

  it("does not re-dispatch an event it has already ignored", async () => {
    // IGNORED has to be terminal, not merely a label: a redelivery must not fall
    // through into the handler, and must not leave a second row.
    const eventId = newEventId();
    const event = {
      ...orderPaidEvent({ notes: unresolvableNotes }),
      event: "payment.failed",
    };

    await postWebhook(event, { eventId });
    const res = await postWebhook(event, { eventId });

    expect(res.status).toBe(200);
    expect(await db.events.findMany({ where: { eventId } })).toHaveLength(1);
    const row = await db.events.findFirstOrThrow({ where: { eventId } });
    expect(row.status).toBe("IGNORED");
    expect(await db.booking.count()).toBe(0);
  });

  it("still dispatches order.paid, so the guard is not simply refusing everything", async () => {
    const flow = await payFor({ packageId: base.pkg.id, selectedScheduleDate: DAY });
    const row = await db.events.findFirstOrThrow({
      where: { eventId: flow.eventId },
    });
    expect(row.status).toBe("SUCCESS");
    const booking = await db.booking.findUniqueOrThrow({ where: { id: flow.bookingId } });
    expect(booking.status).toBe("CONFIRMED");
  });
});

describe("a delivery that fails for a transient reason", () => {
  /**
   * The path that used to strand an event forever.
   *
   * `fatal` is `FailedCount > MAX_EVENT_RETRY_WEBHOOK_COUNT`, so a first failure
   * is never fatal. The catch-all returned 404 without touching the row, leaving
   * it PROCESSING at count 0 — which never reaches the FAILED branch of
   * `processEvent`, so the count never rose, so it never became fatal, so the
   * escalation email never fired. Razorpay retried into the void and stopped.
   *
   * Driven through a real database failure rather than a mock. This used to be
   * an order whose notes named a schedule id that did not exist, so the booking
   * insert failed on the foreign key; notes carry no schedule id any more and
   * the webhook inserts no Booking, so the equivalent is a value the Payments
   * row cannot hold — `totalAmount` is a Postgres `integer`, and an
   * `amount_paid` above ₹2,147,483,647 overflows it inside the transaction.
   *
   * Same shape as the old one in every way that matters: a database error raised
   * inside `confirmPaidBooking`'s try, so it comes back wrapped as
   * BOOKING_CREATE_FAILED rather than as an unhandled throw — which is the
   * distinction the next two tests exist to cover the other side of.
   */
  it("marks the event FAILED and answers 500 so Razorpay retries", async () => {
    const reservation = await reserveOnly();

    const flow = await deliverOrderPaid(reservation, {
      amountPaid: 3_000_000_000_00,
    });

    expect(flow.result.status).toBe(500);
    expect(flow.result.body.success).toBe(false);

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.status).toBe("FAILED");

    // The whole confirm is one transaction, so a failure part-way through leaves
    // the reservation exactly as it was — no half-settled booking, no orphan
    // Payments row for the retry to trip over.
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(booking.status).toBe("RESERVED");
    expect(booking.holdExpiresAt).not.toBeNull();
    expect(await db.payments.count()).toBe(0);
  });

  /**
   * The same stranding bug, for the errors nobody anticipated.
   *
   * The test above passes because the failure is raised inside
   * `confirmPaidBooking` and wrapped in an `OrderPaidEventError` — and the catch
   * in route.ts narrowed on exactly that class. **Anything else fell straight
   * through to `return 500` without touching the Events row**, which is the
   * identical failure the comment above describes as fixed: PROCESSING at count
   * 0 forever, the ladder never climbing, Razorpay retrying into the void.
   *
   * So the fix was only ever half a fix, and the half that was missing is the
   * half that catches the failures you did not think of. These two drive the two
   * throw sites that are genuinely reachable today and are outside any guarded
   * try.
   */
  it("marks the event FAILED when the handler throws an unwrapped TypeError", async () => {
    // `handleOrderPaid` reads `payload.order.entity.notes` before any try block.
    // An order.paid whose payload lacks `order` is a TypeError, not an
    // OrderPaidEventError.
    const eventId = newEventId();
    const event = { ...orderPaidEvent({ notes: {} }), payload: {} };

    const res = await postWebhook(event, { eventId });

    expect(res.status).toBe(500);
    const row = await db.events.findFirstOrThrow({ where: { eventId } });
    expect(row.status).toBe("FAILED");
    expect(await db.booking.count()).toBe(0);
  });

  it("records why it failed, so the row is diagnosable without the logs", async () => {
    const eventId = newEventId();
    const event = { ...orderPaidEvent({ notes: {} }), payload: {} };

    await postWebhook(event, { eventId });

    const row = await db.events.findFirstOrThrow({ where: { eventId } });
    // An unwrapped error has no curated message, so the description has to be
    // built from the error itself rather than left empty.
    expect(row.description).toBeTruthy();
    expect(row.description).toMatch(/TypeError/i);
  });

  /**
   * The payload of the fix: the ladder has to actually climb.
   *
   * Marking one delivery FAILED is only useful because the NEXT delivery then
   * takes `processEvent`'s FAILED branch, increments the count, and eventually
   * escalates to a human. Before the fix `FailedCount` sat at 0 for ever and the
   * escalation email never fired, however many times Razorpay tried.
   */
  it("climbs the retry ladder to an escalation instead of stalling at zero", async () => {
    const eventId = newEventId();
    const event = { ...orderPaidEvent({ notes: {} }), payload: {} };

    const counts: number[] = [];
    for (let i = 0; i <= MAX_EVENT_RETRY_WEBHOOK_COUNT + 1; i++) {
      await postWebhook(event, { eventId });
      const row = await db.events.findFirstOrThrow({ where: { eventId } });
      counts.push(row.FailedCount);
    }

    // Strictly rising, not stuck at 0.
    expect(counts.at(-1)).toBeGreaterThan(0);
    expect(counts.at(-1)).toBeGreaterThanOrEqual(MAX_EVENT_RETRY_WEBHOOK_COUNT);
    // And it ends with a human being told rather than silence.
    expect(mailMock.subjects().join(" ")).toMatch(/Unprocessable Event/i);
  });

  it("a retry refreshes lastProcessingAttempt instead of leaving it stale", async () => {
    // Without the refresh, a row older than four minutes made EVERY subsequent
    // delivery take the RETRY branch at once — the 202 back-pressure never came
    // back and two deliveries could run the handler concurrently for good.
    const eventId = newEventId();
    const stale = new Date(Date.now() - 60 * 60_000);

    await db.events.create({
      data: {
        eventId,
        FailedCount: 0,
        status: "PROCESSING",
        lastProcessingAttempt: stale,
      },
    });

    const reservation = await reserveOnly();
    await deliverOrderPaid(reservation, { eventId });

    const row = await db.events.findFirstOrThrow({ where: { eventId } });
    expect(row.lastProcessingAttempt.getTime()).toBeGreaterThan(stale.getTime());
  });
});

/**
 * Two deliveries for ONE order carrying DIFFERENT event ids.
 *
 * `Events.eventId` is UNIQUE, and `processEvent` refuses a duplicate delivery on
 * that basis — but only when the ids match. Razorpay can emit more than one
 * event for the same order, and then nothing upstream deduplicates: both reach
 * `confirmPaidBooking` as legitimately distinct events.
 *
 * What stops them double-writing is the `SELECT ... FOR UPDATE` on the Booking
 * row. Without it both transactions read RESERVED, both fall past the
 * already-CONFIRMED check, and both create a Payments row for one payment.
 */
describe("two distinct events for the same order", () => {
  it("produces one Payments row when delivered concurrently", async () => {
    const reservation = await reserveOnly();

    const [a, b] = await Promise.all([
      deliverOrderPaid(reservation, { eventId: newEventId() }),
      deliverOrderPaid(reservation, { eventId: newEventId() }),
    ]);

    expect([a.result.status, b.result.status]).toEqual([200, 200]);
    expect(await db.booking.count()).toBe(1);
    // The assertion that fails without the row lock.
    expect(await db.payments.count()).toBe(1);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");
  });

  it("settles BOTH events rather than stranding the loser at PROCESSING", async () => {
    const reservation = await reserveOnly();

    const first = newEventId();
    const second = newEventId();
    await deliverOrderPaid(reservation, { eventId: first });
    await deliverOrderPaid(reservation, { eventId: second });

    /**
     * The second delivery finds the booking already CONFIRMED and returns
     * early. That early return used to skip the `Events` update entirely,
     * leaving the row at PROCESSING with no bookingId — and `processEvent`
     * re-claims a PROCESSING row older than four minutes, so it would have been
     * retried for ever against a booking that was already correct.
     */
    for (const eventId of [first, second]) {
      const row = await db.events.findFirstOrThrow({ where: { eventId } });
      expect(row.status, `event ${eventId}`).toBe("SUCCESS");
      expect(row.bookingId).toBe(reservation.bookingId);
    }

    expect(await db.payments.count()).toBe(1);
  });
});
