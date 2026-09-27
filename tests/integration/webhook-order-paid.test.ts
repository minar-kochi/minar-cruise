/**
 * The `order.paid` webhook, end to end.
 *
 * What this route is FOR changed in 2026-08-decouple-slots. It used to be where
 * a booking came into existence: the Razorpay `notes` carried thirteen fields
 * describing the intended booking, and `Booking`, `Payments` and — on the
 * `schedule.create` path — `Schedule` were all built here, out of the payload.
 * Now `reserveBookingAndCreateOrder` writes the booking RESERVED, with its seats
 * held and its `Schedule` resolved or created, BEFORE the order exists. Notes
 * are down to `{ v, bookingId, Mode }`.
 *
 * So the route builds nothing any more. It finds the row the payload names,
 * checks the payload against what we already wrote, and flips it to CONFIRMED.
 * These tests are organised around exactly that: the confirm, the two checks
 * that make the payload untrusted, and the two anomalies that are recorded
 * rather than refused because the money is already captured.
 *
 * Every test drives the real exported `POST` with a genuinely HMAC-signed body,
 * so signature verification, the idempotency state machine and the handler are
 * all live.
 *
 * Signature note worth carrying: the route verifies the HMAC over the RAW request
 * body and only parses it afterwards, which is what Razorpay signs.
 * tests/helpers/webhook.ts serialises once and signs that same string, so the two
 * can genuinely disagree — see "bodies whose raw bytes differ from their round
 * trip" below for the cases that used to slip through.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import {
  addDaysToKey,
  dayKeyOfDateColumn,
  istDayKeyOf,
  istMinutesOfInstant,
  istToday,
} from "@/lib/datetime";
import { resetDb, type Baseline } from "../helpers/db";
import { makeBooking, makeClosure, makeSchedule } from "../helpers/factories";
import { deliverOrderPaid, payFor, reserveOrder } from "../helpers/flow";
import { postRawWebhook, postWebhook, signBody } from "../helpers/webhook";
import { newEventId, orderPaidEvent } from "../fixtures/razorpay";
import { mailMock, razorpayMock } from "../setup/mocks";

let base: Baseline;
const DAY = addDaysToKey(istToday(), 30);

beforeEach(async () => {
  base = await resetDb();
  razorpayMock.reset();
  mailMock.reset();
});

/** The sailing DAY's bookings land on, when the test wants one to exist already. */
function withSchedule() {
  return makeSchedule({
    day: DAY,
    packageId: base.pkg.id,
    packageStartMinutesIst: base.pkg.startMinutesIst,
    packageDurationMinutes: base.pkg.duration,
  });
}

/** Holds seats and creates the order for DAY, without delivering a webhook. */
function reserveOnly(
  overrides: { numOfAdults?: number; numOfChildren?: number; numOfBaby?: number } = {},
) {
  return reserveOrder({
    packageId: base.pkg.id,
    selectedScheduleDate: DAY,
    ...overrides,
  });
}

/**
 * Current-shape notes naming a booking that was never written.
 *
 * Enough to get a body past the signature gate and into the handler, which is
 * all the signature tests need. The handler then refuses it with
 * BOOKING_NOT_FOUND, and refusing still leaves the `Events` row those tests
 * assert on.
 */
const strayNotes = { v: 2, bookingId: "bk_not_a_row" };

describe("signature verification", () => {
  it("accepts a correctly signed body", async () => {
    await withSchedule();

    const flow = await payFor({ packageId: base.pkg.id, selectedScheduleDate: DAY });

    expect(flow.result.status).toBe(200);
    expect(flow.result.body.success).toBe(true);
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: flow.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");
  });

  it("rejects a tampered signature and leaves the reservation untouched", async () => {
    await withSchedule();

    // "writes nothing" is no longer the right assertion: the RESERVED row
    // already exists, written when the order was created. What must not happen
    // is that a body we cannot authenticate moves it.
    const reservation = await reserveOnly();
    const event = orderPaidEvent({
      notes: reservation.notes,
      amountPaid: reservation.amount,
      orderId: reservation.orderId,
    });

    const res = await postWebhook(event, {
      eventId: newEventId(),
      signature: "deadbeef".repeat(8),
    });

    // 200, NOT 401 — deliberate. Razorpay retries on any non-2xx, and a bad
    // signature will never become a good one, so the route ends the delivery
    // rather than inviting an infinite retry loop. Asserting 401 here would be
    // asserting a bug.
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(booking.status).toBe("RESERVED");
    expect(await db.payments.count()).toBe(0);
    expect(await db.events.count()).toBe(0);
  });

  it("rejects a body signed with the wrong secret", async () => {
    const event = orderPaidEvent({ notes: strayNotes });
    const res = await postWebhook(event, {
      eventId: newEventId(),
      signature: signBody(event, "not_the_webhook_secret"),
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(await db.events.count()).toBe(0);
  });

  it("rejects a body mutated after signing", async () => {
    const event = orderPaidEvent({ notes: strayNotes });
    const signature = signBody(event);
    // Someone raises the amount in flight; the signature no longer matches.
    event.payload.order.entity.amount_paid = 1;

    const res = await postWebhook(event, { eventId: newEventId(), signature });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(await db.events.count()).toBe(0);
  });

  it("refuses a request with no signature header", async () => {
    const event = orderPaidEvent({ notes: {} });
    const res = await postWebhook(event, { eventId: newEventId(), omitSignature: true });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(await db.events.count()).toBe(0);
  });

  it("refuses a request with no event id header", async () => {
    const event = orderPaidEvent({ notes: {} });
    const res = await postWebhook(event, { eventId: "unused", omitEventId: true });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(await db.events.count()).toBe(0);
  });

  /**
   * The cases a `JSON.parse` → `JSON.stringify` round trip does NOT preserve.
   *
   * These are the ones that matter, because the route used to verify the digest
   * of the re-serialised object rather than of the bytes Razorpay signed. Both
   * bodies below are correctly signed and must be accepted; under the old
   * implementation the recomputed digest covered different bytes and both were
   * rejected with a 200 — which means Razorpay never retries and a booking the
   * customer has already paid for is lost with no trace.
   *
   * Asserted on `db.events.count()` rather than on a completed booking: the
   * Events row is written immediately after verification, so it is the narrowest
   * available proof that the signature gate let the request through, and it does
   * not depend on the rest of the pipeline succeeding. That independence matters
   * more than it used to — these notes name no real booking, so the handler
   * refuses them, and the row is still there to prove the gate opened.
   */
  describe("bodies whose raw bytes differ from their round trip", () => {
    it("accepts non-ASCII sent as \\uXXXX escapes", async () => {
      const event = orderPaidEvent({
        notes: { ...strayNotes, customerNote: "Sünset Crüise" },
      });

      // Razorpay escapes non-ASCII; JSON.stringify emits the literal character.
      // So the wire form and the round-trip form are different byte strings.
      const raw = JSON.stringify(event)
        .replaceAll("ü", "\\u00fc");
      expect(raw).not.toBe(JSON.stringify(JSON.parse(raw)));

      const res = await postRawWebhook(raw, { eventId: newEventId() });

      expect(res.status).not.toBe(400);
      expect(await db.events.count()).toBe(1);
    });

    it("accepts notes whose keys are not in JSON.parse's reordered order", async () => {
      const event = orderPaidEvent({ notes: strayNotes });

      // `JSON.parse` hoists integer-like keys to numeric-ascending order, so
      // re-stringifying moves "1" in front of "zeta".
      const raw = JSON.stringify(event).replace(
        '"notes":{"v":2,"bookingId":"bk_not_a_row"}',
        '"notes":{"zeta":"z","1":"one","v":2,"bookingId":"bk_not_a_row"}',
      );
      expect(raw).not.toBe(JSON.stringify(JSON.parse(raw)));

      const res = await postRawWebhook(raw, { eventId: newEventId() });

      expect(res.status).not.toBe(400);
      expect(await db.events.count()).toBe(1);
    });
  });
});

describe("confirming a reserved booking", () => {
  it("moves RESERVED to CONFIRMED, writes Payments and clears the hold", async () => {
    const schedule = await withSchedule();

    const reservation = await reserveOnly({
      numOfAdults: 2,
      numOfChildren: 1,
      numOfBaby: 1,
    });

    // The state a customer is in while the Razorpay modal is open. None of this
    // existed before the payload arrived under the old design, which is why the
    // webhook had to be trusted with rebuilding it.
    const held = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(held.status).toBe("RESERVED");
    expect(held.holdExpiresAt).not.toBeNull();
    expect(held.quotedTotalPaise).toBe(reservation.amount);
    expect(held.razorpayOrderId).toBe(reservation.orderId);
    expect(await db.payments.count()).toBe(0);

    const flow = await deliverOrderPaid(reservation);
    expect(flow.result.status).toBe(200);
    expect(flow.result.body.success).toBe(true);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: flow.bookingId },
      include: { payment: true, user: true, schedule: true },
    });

    // The id came from the notes, and the notes are now nothing BUT the id —
    // which is why the two checks in the next describe block have to exist.
    expect(booking.id).toBe(flow.notes.bookingId);
    expect(booking.status).toBe("CONFIRMED");
    // Cleared, not merely ignored. `seatConsumingBookingWhere` reads
    // holdExpiresAt only for RESERVED rows, but leaving a stale instant on a
    // confirmed booking would make every "holds that lapsed" report wrong.
    expect(booking.holdExpiresAt).toBeNull();

    expect(booking.scheduleId).toBe(schedule.id);
    expect(booking.numOfAdults).toBe(2);
    expect(booking.numOfChildren).toBe(1);
    expect(booking.numOfBaby).toBe(1);
    expect(booking.totalBooking).toBe(4); // the $extends computed field

    expect(booking.user.email).toBe("customer@test.invalid");
    expect(booking.payment).not.toBeNull();
    expect(await db.payments.count()).toBe(1);

    const event = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(event.status).toBe("SUCCESS");
    expect(event.bookingId).toBe(booking.id);
  });

  it("stores money as whole rupees, GST-consistent with the paise charged", async () => {
    await withSchedule();

    // 2 adults @ ₹1000 + 1 child @ ₹500 = ₹2500 base, +5% = ₹2625.
    const flow = await payFor({
      packageId: base.pkg.id,
      selectedScheduleDate: DAY,
      numOfAdults: 2,
      numOfChildren: 1,
    });
    expect(flow.amount).toBe(262_500);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: flow.bookingId },
      include: { payment: true },
    });
    // The figure was quoted and stored at RESERVATION time, so the webhook has
    // something to compare `amount_paid` against rather than simply believing it.
    expect(booking.quotedTotalPaise).toBe(262_500);

    const p = booking.payment;
    // A confirmed booking always has one; narrow rather than assert past it,
    // since `Booking.paymentsId` became nullable for RESERVED holds.
    expect(p).not.toBeNull();
    if (!p) throw new Error("confirmed booking has no payment row");

    // Payments columns are Int RUPEES, while Razorpay deals in paise.
    expect(p.totalAmount).toBe(2625);
    expect(Number.isInteger(p.totalAmount)).toBe(true);
    expect(Number.isInteger(p.baseAmount)).toBe(true);
    expect(Number.isInteger(p.gstAmount)).toBe(true);
    expect(p.baseAmount + p.gstAmount).toBe(p.totalAmount);
    expect(p.gstRate).toBe(5);
    // Public flow: the whole amount is captured up front, nothing is "advance".
    expect(p.advancePaid).toBe(0);
  });
});

describe("the sailing is opened before the money moves, not by the webhook", () => {
  /**
   * Replaces the old "schedule.create — the webhook opens the sailing too"
   * block. The property it protected is unchanged and still worth pinning: a
   * date with no sailing must end up with exactly ONE sailing, carrying real
   * instants, and the booking must be on it. What moved is WHEN — the Schedule
   * is now created inside the same transaction that holds the seats, so it
   * exists before Razorpay is ever called.
   */
  it("creates the Schedule at reservation time, with instants derived by the production rule", async () => {
    // No schedule for DAY: the reservation has to open one.
    const reservation = await reserveOnly();

    const schedule = await db.schedule.findFirstOrThrow();
    expect(schedule.id).toBe(reservation.scheduleId);
    expect(dayKeyOfDateColumn(schedule.day)).toBe(DAY);
    expect(schedule.scheduleStatus).toBe("AVAILABLE");
    expect(schedule.packageId).toBe(base.pkg.id);

    // A sailing with a hold on it must never be left without an instant: a NULL
    // startsAt hides it from every instant-based query while a customer is
    // paying for a seat on it. `Schedule_instants_present` now requires them on
    // every row, closures included.
    expect(schedule.startsAt).not.toBeNull();
    expect(schedule.endsAt).not.toBeNull();
    expect(istMinutesOfInstant(schedule.startsAt!)).toBe(base.pkg.startMinutesIst);

    // The invariant Schedule_day_matches_startsAt enforces, verified through a
    // real round trip rather than in the abstract.
    expect(istDayKeyOf(schedule.startsAt!)).toBe(dayKeyOfDateColumn(schedule.day));

    const held = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(held.scheduleId).toBe(schedule.id);
    expect(held.status).toBe("RESERVED");
  });

  it("adds no second Schedule when the payment lands", async () => {
    const flow = await payFor({ packageId: base.pkg.id, selectedScheduleDate: DAY });

    expect(flow.result.status).toBe(200);
    expect(await db.schedule.count()).toBe(1);

    const booking = await db.booking.findUniqueOrThrow({ where: { id: flow.bookingId } });
    expect(booking.scheduleId).toBe(flow.scheduleId);
    expect(booking.status).toBe("CONFIRMED");
  });

  it("leaves no Schedule behind when the order never happens", async () => {
    /**
     * The rollback the old "does not leave a Schedule behind when the booking
     * fails" test guarded, at its new address.
     *
     * It used to mean "the webhook's create-Schedule-and-Booking transaction is
     * atomic". The failure that can now orphan a sailing is Razorpay refusing
     * the order AFTER we have opened one and held seats on it, so
     * `releaseReservation` has to undo both — otherwise the boat is blocked for
     * the whole hold window over an order that never existed.
     */
    razorpayMock.create.mockRejectedValueOnce(new Error("razorpay is unreachable"));

    await expect(reserveOnly()).rejects.toThrow();

    expect(await db.booking.count()).toBe(0);
    expect(await db.schedule.count()).toBe(0);
  });
});

describe("the notes are a claim, not a record", () => {
  /**
   * The point of the whole change, and the coverage that replaces the
   * "schedule.create -> schedule.existing rewrite" block.
   *
   * That rewrite existed because the webhook had to reconstruct a booking from
   * `notes` and the world could have moved underneath it — a schedule appearing
   * in the gap, or belonging to someone else's package. There is nothing to
   * reconstruct now, so the race is gone; what replaces it is that the two
   * facts the payload asserts are checked against the two facts we wrote at
   * reservation time. Neither check could exist before, because the booking was
   * built FROM the payload.
   *
   * Both refusals are FATAL (200, so Razorpay stops retrying something that
   * will never succeed) and both mail a human — the customer's money has
   * already been captured, so a person has to resolve it either way.
   */
  it("refuses a payload naming a booking that does not exist", async () => {
    await withSchedule();
    const reservation = await reserveOnly();

    const flow = await deliverOrderPaid(reservation, {
      notes: { ...reservation.notes, bookingId: "bk_never_written" },
    });

    expect(flow.result.status).toBe(200);
    expect(flow.result.body.success).toBe(false);

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.status).toBe("FAILED");
    expect(row.description).toContain("bk_never_written");
    expect(row.description).toMatch(/does not exist/i);

    // The real reservation is untouched — a payload that names the wrong row
    // must not settle the right one by accident.
    const held = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(held.status).toBe("RESERVED");
    expect(await db.payments.count()).toBe(0);
    expect(mailMock.callCount()).toBeGreaterThan(0);
  });

  it("refuses a payload whose order is not the one the seats were held against", async () => {
    await withSchedule();
    const reservation = await reserveOnly();

    // A valid booking id replayed against a different order — the case
    // `Booking.razorpayOrderId` was added for. Without it, `notes.bookingId`
    // alone would let any paid order settle any booking.
    const flow = await deliverOrderPaid(reservation, { orderId: "order_SOMEONE_ELSE" });

    expect(flow.result.status).toBe(200);
    expect(flow.result.body.success).toBe(false);

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.status).toBe("FAILED");
    expect(row.description).toContain(reservation.orderId);
    expect(row.description).toContain("order_SOMEONE_ELSE");

    const held = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
    });
    expect(held.status).toBe("RESERVED");
    expect(held.holdExpiresAt).not.toBeNull();
    expect(await db.payments.count()).toBe(0);
    expect(mailMock.callCount()).toBeGreaterThan(0);
  });

  it("does not let one customer's order settle another customer's booking", async () => {
    await withSchedule();
    const first = await reserveOnly();
    const second = await reserveOnly();

    // Second customer's order id, first customer's booking id.
    const flow = await deliverOrderPaid(first, { orderId: second.orderId });

    expect(flow.result.body.success).toBe(false);
    for (const id of [first.bookingId, second.bookingId]) {
      const row = await db.booking.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe("RESERVED");
    }
    expect(await db.payments.count()).toBe(0);
  });

  it("records — but does not refuse — an amount that differs from the quote", async () => {
    /**
     * The same trade-off the capacity guard makes, for the same reason.
     * `payment_capture: 1` means Razorpay took the money before this route ran,
     * so refusing would leave a charged customer with no ticket and a refund to
     * issue. The mismatch is flagged on the Events row instead, and the
     * Payments row records what was ACTUALLY captured rather than what we
     * quoted — the books have to agree with the bank, not with our arithmetic.
     */
    await withSchedule();
    const reservation = await reserveOnly();

    const flow = await deliverOrderPaid(reservation, {
      amountPaid: reservation.amount + 100,
    });

    expect(flow.result.status).toBe(200);
    expect(flow.result.body.success).toBe(true);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: reservation.bookingId },
      include: { payment: true },
    });
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.payment?.totalAmount).toBe((reservation.amount + 100) / 100);

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    // SUCCESS, like an oversell: the booking is paid and recorded, which is what
    // SUCCESS asserts. FAILED would send the next redelivery back through here
    // against a booking that is already confirmed.
    expect(row.status).toBe("SUCCESS");
    expect((row.metadata as any).amountMismatch).toBe(true);
  });

  it("does not flag a payment that matches the quote", async () => {
    await withSchedule();
    const flow = await payFor({ packageId: base.pkg.id, selectedScheduleDate: DAY });

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.status).toBe("SUCCESS");
    // Not merely falsy: `metadata` is the plain booking when nothing is flagged,
    // so the key is absent rather than false.
    expect((row.metadata as any).amountMismatch).toBeUndefined();
  });
});

describe("capacity is re-checked at payment time", () => {
  /**
   * NOTE FOR ANYONE READING THE DIFF: the guard is unchanged, and it still only
   * REPORTS. `payment_capture: 1` means Razorpay has already taken the money by
   * the time `order.paid` arrives, so refusing the booking would leave a charged
   * customer with no ticket and a refund to issue. Two extra passengers is a
   * phone call; that is a chargeback.
   *
   * What changed is WHAT it can still catch. Seats used to be counted at order
   * time with nothing reserving them, so two customers could pass the check on
   * the last seats independently and both be charged — an ordinary oversell,
   * and the guard was the only thing that ever noticed. Reservation now takes
   * the `FOR UPDATE` lock and writes a seat-consuming row BEFORE the order, so
   * that oversell is refused while refusing is still free (first test below).
   *
   * The guard therefore now catches DRIFT: something that changed the sailing
   * between the hold and the payment — an admin blocking out seats, or closing
   * the sailing. That is what the rest of this block tests.
   */
  it("refuses the oversell at reservation time, so it never reaches the webhook", async () => {
    await db.bookingConfig.update({
      where: { id: "singleton" },
      data: { maxBoatSeat: 2 },
    });
    await withSchedule();

    await reserveOnly({ numOfAdults: 2 });

    // The second customer is turned away before Razorpay is called at all —
    // exactly one order was created, so there is no second payment to refund.
    await expect(reserveOnly({ numOfAdults: 2 })).rejects.toThrow(/full/i);
    expect(razorpayMock.callCount()).toBe(1);
    expect(await db.booking.count()).toBe(1);
  });

  /**
   * The test that earns the `FOR UPDATE`, moved to where the lock now lives.
   *
   * Run concurrently, both reservations read the seat count. Without the row
   * lock they both see zero under READ COMMITTED and BOTH succeed, so this fails
   * with two bookings rather than one — a genuine reproduction of the race
   * rather than a timing accident. With the lock the second blocks until the
   * first commits and then counts its seats, which is deterministic in both
   * interleavings.
   *
   * If this ever hangs for 30s and times out, check that TEST_DATABASE_URL is
   * not pointed at the pgbouncer URL: it carries `connection_limit=1`, so the
   * transaction holding the lock and the one waiting for it would deadlock on
   * the connection pool rather than on the row.
   */
  it("serialises concurrent reservations so the second sees the first's seats", async () => {
    await db.bookingConfig.update({
      where: { id: "singleton" },
      data: { maxBoatSeat: 2 },
    });
    await withSchedule();

    const settled = await Promise.allSettled([
      reserveOnly({ numOfAdults: 2 }),
      reserveOnly({ numOfAdults: 2 }),
    ]);

    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    expect(settled.filter((s) => s.status === "rejected")).toHaveLength(1);
    expect(await db.booking.count()).toBe(1);
  });

  /**
   * The drift the guard still exists for.
   *
   * An admin writes a block-out while the customer is in the Razorpay modal.
   * ADMIN_HOLD consumes seats exactly like CONFIRMED (see seatConsumption.ts),
   * so the boat is full by the time the payment lands — and the hold the
   * customer is paying for was taken when it was not.
   */
  async function fillTheBoatMidCheckout() {
    await db.bookingConfig.update({
      where: { id: "singleton" },
      data: { maxBoatSeat: 2 },
    });
    await withSchedule();

    const reservation = await reserveOnly({ numOfAdults: 2 });
    await makeBooking({
      scheduleId: reservation.scheduleId,
      numOfAdults: 2,
      status: "ADMIN_HOLD",
    });

    return deliverOrderPaid(reservation);
  }

  it("still confirms the booking that exceeds capacity — the money is already taken", async () => {
    const flow = await fillTheBoatMidCheckout();

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: flow.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");

    const bookings = await db.booking.findMany();
    const seats = bookings.reduce((n, b) => n + b.totalBooking, 0);
    expect(seats).toBe(4); // on a 2-seat boat
  });

  it("records the oversell on the offending event", async () => {
    const flow = await fillTheBoatMidCheckout();

    const row = await db.events.findFirstOrThrow({
      where: { eventId: flow.eventId },
    });

    // SUCCESS, not FAILED: the booking exists. FAILED would send a redelivery
    // back into the handler against a booking that is already CONFIRMED.
    expect(row.status).toBe("SUCCESS");
    expect((row.metadata as any).capacityCheck.overBy).toBe(2);
    expect((row.metadata as any).capacityCheck.anomalies).toContain("OVERSOLD");
    // The booking shape survives alongside the anomaly, so metadata.id still
    // resolves the way it does on the happy path.
    expect((row.metadata as any).id).toBeTruthy();
  });

  it("writes the greppable line on the event that observed it", async () => {
    const flow = await fillTheBoatMidCheckout();

    /**
     * `[OVERSOLD]` is a machine-greppable contract (`describeAssessment`), and
     * it belongs on the EVENT — beside the delivery that saw the anomaly —
     * which is what `capacity-guard.ts` documents as the ops query.
     *
     * It used to be written to `Booking.description`. That clobbered "Online
     * Payment", a field the schema says nothing should switch on any more, and
     * when only an amount mismatch was flagged it wrote the EMPTY STRING,
     * because `describeAssessment` returns "" for zero capacity anomalies.
     */
    const row = await db.events.findFirstOrThrow({
      where: { eventId: flow.eventId },
    });
    expect(row.description).toMatch(/^\[OVERSOLD\]/);
    expect(row.description).toContain("4/2");

    // ...and the booking keeps the description it was reserved with.
    const booking = await db.booking.findUniqueOrThrow({
      where: { id: flow.bookingId },
    });
    expect(booking.description).toBe("Online Payment");
  });

  it("alerts a human about the oversell", async () => {
    await fillTheBoatMidCheckout();
    expect(mailMock.subjects().join(" ")).toMatch(/Capacity exceeded/i);
  });

  it("does not flag the booking that fits", async () => {
    await withSchedule();
    const flow = await payFor({ packageId: base.pkg.id, selectedScheduleDate: DAY });

    const row = await db.events.findFirstOrThrow({
      where: { eventId: flow.eventId },
    });
    expect((row.metadata as any).capacityCheck).toBeUndefined();
    const booking = await db.booking.findUniqueOrThrow({ where: { id: flow.bookingId } });
    expect(booking.description).not.toMatch(/OVERSOLD/);
  });

  it("does not flag a party that lands exactly on capacity", async () => {
    // The off-by-one that would alert on every sold-out sailing.
    await db.bookingConfig.update({
      where: { id: "singleton" },
      data: { maxBoatSeat: 2 },
    });
    await withSchedule();

    const flow = await payFor({
      packageId: base.pkg.id,
      selectedScheduleDate: DAY,
      numOfAdults: 2,
    });

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect((row.metadata as any).capacityCheck).toBeUndefined();
    const booking = await db.booking.findUniqueOrThrow({ where: { id: flow.bookingId } });
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.description).not.toMatch(/OVERSOLD/);
  });
});

describe("a sailing an admin closed while the customer was paying", () => {
  /**
   * `resolveSailingForBooking` refuses BLOCKED and EXCLUSIVE at ORDER time,
   * but nothing re-checked at payment time — so a paid booking landed on a slot
   * an admin had since closed, and nothing said so.
   *
   * The example used to be BLOCKED. It cannot be any more, and that is an
   * improvement rather than lost coverage: 2026-08-decouple-slots redefined
   * BLOCKED as a CLOSURE over a window with `packageId` NULL, so
   * `db.schedule.update({ scheduleStatus: "BLOCKED" })` on a real sailing now
   * fails the `Schedule_closure_has_no_package` CHECK, and laying a separate
   * closure over it fails the overlap EXCLUDE. Both are pinned in the last two
   * tests below — the database refuses that particular drift outright, which is
   * strictly better than reporting it afterwards.
   *
   * What an admin can still do mid-checkout is change a sailing's status without
   * making it a closure, and the guard flags EVERY status that is not AVAILABLE.
   */
  async function closeSailingAfterOrdering(
    scheduleStatus: "EXCLUSIVE" | "MAINTENANCE",
  ) {
    await withSchedule();
    const reservation = await reserveOnly({ numOfAdults: 2 });

    await db.schedule.update({
      where: { id: reservation.scheduleId },
      data: { scheduleStatus },
    });

    return deliverOrderPaid(reservation);
  }

  it("still confirms the booking, because the customer has already paid", async () => {
    const flow = await closeSailingAfterOrdering("EXCLUSIVE");

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: flow.bookingId },
    });
    expect(booking.status).toBe("CONFIRMED");
  });

  it("records which status the sailing had at payment time", async () => {
    const flow = await closeSailingAfterOrdering("EXCLUSIVE");

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.status).toBe("SUCCESS");
    expect((row.metadata as any).capacityCheck.anomalies).toContain(
      "SLOT_NOT_BOOKABLE",
    );
    expect((row.metadata as any).capacityCheck.slotStatus).toBe("EXCLUSIVE");

    expect(row.description).toMatch(/\[SLOT_NOT_BOOKABLE\]/);
    expect(row.description).toContain("EXCLUSIVE");

    // The booking is untouched: the anomaly is a fact about the delivery.
    const booking = await db.booking.findUniqueOrThrow({ where: { id: flow.bookingId } });
    expect(booking.description).toBe("Online Payment");
  });

  it("does the same for MAINTENANCE, which the order-time gate does not refuse", async () => {
    // The guard is deliberately a SUPERSET of the order-time rule. Being broader
    // can only produce more alerts, never fewer bookings.
    const flow = await closeSailingAfterOrdering("MAINTENANCE");

    const booking = await db.booking.findUniqueOrThrow({ where: { id: flow.bookingId } });
    expect(booking.status).toBe("CONFIRMED");

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.description).toContain("MAINTENANCE");
  });

  it("alerts a human", async () => {
    await closeSailingAfterOrdering("EXCLUSIVE");
    expect(mailMock.subjects().join(" ")).toMatch(/Capacity exceeded/i);
  });

  it("cannot be turned into a closure at all while it is a sailing", async () => {
    const reservation = await reserveOnly();

    // The old fixture for this whole block. A closure belongs to the boat, not
    // to a package, so BLOCKED with a packageId is now unstorable.
    await expect(
      db.schedule.update({
        where: { id: reservation.scheduleId },
        data: { scheduleStatus: "BLOCKED" },
      }),
    ).rejects.toThrow(/23514|Schedule_closure_has_no_package/);
  });

  it("cannot have a closure laid over it either", async () => {
    await reserveOnly();

    // The other way an admin might close the day mid-checkout. The overlap
    // EXCLUDE stopped exempting BLOCKED rows, so a whole-day closure over a live
    // sailing is refused by the database rather than silently coexisting with it.
    await expect(makeClosure({ day: DAY })).rejects.toThrow(
      /23P01|exclusion constraint/,
    );
  });
});

describe("orders placed before the migration — the v1 notes bridge", () => {
  /**
   * TEMPORARY, like the code it drives: delete with `legacy-v1-notes.ts` one
   * release after 2026-08-decouple-slots ships.
   *
   * An order created by the previous version carries the whole booking in its
   * notes and has NO Booking row, because that version wrote one only when the
   * webhook arrived. Those orders are in flight for as long as a Razorpay
   * checkout session lasts, so the bridge materialises the row that version
   * would have produced and then confirms it through the SAME path as a current
   * order — which is what these tests check, by asserting the outcome is
   * indistinguishable from a v2 confirm.
   *
   * `razorpayNotesV1Schema` is the shape. Note the STRING seat counts: Razorpay
   * hands note values back as strings however they were sent, and the v1 notes
   * were read straight out of the payload — one of the two reasons the shape had
   * to go.
   */
  function v1Order(notes: Record<string, unknown>, amount: number) {
    return {
      notes,
      amount,
      orderId: `order_LEGACY${String(amount)}`,
      // Named by the notes, but not a row that exists yet — which is the whole
      // difference between a v1 order and a current one.
      bookingId: notes.bookingId as string,
      scheduleId: (notes.scheduleId as string) ?? "",
    };
  }

  it("confirms a legacy order onto the schedule its notes named", async () => {
    const schedule = await withSchedule();
    const user = await db.user.create({
      data: { name: "Legacy Customer", email: "legacy@test.invalid", contact: "9876543210" },
    });

    const flow = await deliverOrderPaid(
      v1Order(
        {
          eventType: "schedule.existing",
          bookingId: "legacy_booking_existing",
          packageId: base.pkg.id,
          userId: user.id,
          name: "Legacy Customer",
          email: "legacy@test.invalid",
          adultCount: "2",
          childCount: "0",
          babyCount: "0",
          scheduleId: schedule.id,
          scheduledDate: DAY,
        },
        210_000,
      ),
    );

    expect(flow.result.status).toBe(200);
    expect(flow.result.body.success).toBe(true);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: "legacy_booking_existing" },
      include: { payment: true },
    });
    // Confirmed through the one confirm path, so it looks exactly like a v2
    // booking: CONFIRMED, a Payments row, no lingering hold.
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.holdExpiresAt).toBeNull();
    expect(booking.scheduleId).toBe(schedule.id);
    expect(booking.numOfAdults).toBe(2);
    expect(booking.payment?.totalAmount).toBe(2100);
    expect(await db.schedule.count()).toBe(1);

    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.status).toBe("SUCCESS");
    expect(row.bookingId).toBe(booking.id);
  });

  it("resolves the old schedule.create path by the package's own departure", async () => {
    // `(day, slot)` is what the old create path resolved by, and it no longer
    // exists. The bridge derives the departure window from the package instead,
    // which is what the slot stood for anyway.
    const user = await db.user.create({
      data: { name: "Legacy Customer", email: "legacy@test.invalid", contact: "9876543210" },
    });

    const flow = await deliverOrderPaid(
      v1Order(
        {
          eventType: "schedule.create",
          bookingId: "legacy_booking_create",
          packageId: base.pkg.id,
          userId: user.id,
          name: "Legacy Customer",
          email: "legacy@test.invalid",
          adultCount: "2",
          childCount: "1",
          babyCount: "0",
          scheduledDate: DAY,
        },
        262_500,
      ),
    );

    expect(flow.result.body.success).toBe(true);

    const schedule = await db.schedule.findFirstOrThrow();
    expect(dayKeyOfDateColumn(schedule.day)).toBe(DAY);
    expect(schedule.packageId).toBe(base.pkg.id);
    expect(istMinutesOfInstant(schedule.startsAt!)).toBe(base.pkg.startMinutesIst);

    const booking = await db.booking.findUniqueOrThrow({
      where: { id: "legacy_booking_create" },
      include: { payment: true },
    });
    expect(booking.status).toBe("CONFIRMED");
    expect(booking.scheduleId).toBe(schedule.id);
    expect(booking.numOfAdults).toBe(2);
    expect(booking.numOfChildren).toBe(1);
    expect(booking.payment?.totalAmount).toBe(2625);
  });

  it("refuses notes that match neither shape", async () => {
    // The bridge is a fallback, not a hole: anything that is neither v2 nor v1
    // is UNKNOWN_NOTES_EVENT, fatal, and mailed to a human.
    const flow = await deliverOrderPaid(
      v1Order({ bookingId: "who_knows", somethingElse: true }, 100_000),
    );

    expect(flow.result.body.success).toBe(false);
    const row = await db.events.findFirstOrThrow({ where: { eventId: flow.eventId } });
    expect(row.status).toBe("FAILED");
    expect(await db.booking.count()).toBe(0);
    expect(mailMock.callCount()).toBeGreaterThan(0);
  });
});
