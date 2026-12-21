/**
 * Closing the Razorpay modal puts the seats back on sale immediately.
 *
 * Before `user.releaseCheckoutHold`, an abandoned checkout kept its seats for
 * the whole `reservationHoldMinutes`: on a nearly full sailing, one customer
 * changing their mind meant "Booking is full" for everyone else for fifteen
 * minutes. What is pinned here:
 *
 *   - a released hold stops consuming seats, and the row stays RESERVED (the
 *     same shape as a hold that lapsed on its own);
 *   - it is NOT released while Razorpay reports a payment that may still land,
 *     or when Razorpay cannot be asked;
 *   - it needs the matching order id, not just the booking id;
 *   - it cannot touch a confirmed booking;
 *   - a payment that arrives after the release is still confirmed.
 *
 * `orders.fetchPayments` is mocked (tests/setup/mocks.ts) and answers "no
 * payments" unless a test says otherwise.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { addDaysToKey, istToday } from "@/lib/datetime";
import { seatConsumingBookingWhere } from "@/lib/helpers/seatConsumption";
import { resetDb, type Baseline } from "../helpers/db";
import { fillSeats, makeSchedule } from "../helpers/factories";
import { deliverOrderPaid, reserveOrder } from "../helpers/flow";
import { caller } from "../helpers/trpc";
import { razorpayMock } from "../setup/mocks";

let base: Baseline;
const SOON = addDaysToKey(istToday(), 30);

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

async function seatsConsumed(scheduleId: string) {
  const rows = await db.booking.findMany({
    where: { scheduleId, ...seatConsumingBookingWhere() },
    select: { numOfAdults: true, numOfChildren: true, numOfBaby: true },
  });
  return rows.reduce(
    (n, b) => n + b.numOfAdults + b.numOfChildren + b.numOfBaby,
    0,
  );
}

const release = (r: { bookingId: string; orderId: string }) =>
  caller.user.releaseCheckoutHold({
    bookingId: r.bookingId,
    orderId: r.orderId,
  });

describe("releaseCheckoutHold", () => {
  it("frees the seats at once and leaves the row RESERVED", async () => {
    const schedule = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
      numOfAdults: 3,
    });
    expect(await seatsConsumed(schedule.id)).toBe(3);

    await expect(release(held)).resolves.toEqual({ released: true });

    expect(await seatsConsumed(schedule.id)).toBe(0);
    const row = await db.booking.findUniqueOrThrow({
      where: { id: held.bookingId },
    });
    expect(row.status).toBe("RESERVED");
    expect(row.holdExpiresAt!.getTime()).toBeLessThanOrEqual(Date.now());
    expect(razorpayMock.fetchPayments).toHaveBeenCalledWith(held.orderId);
  });

  it("lets the next customer have the seats the closed checkout held", async () => {
    const schedule = await sailing();
    await fillSeats(schedule.id, 147);
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
      numOfAdults: 3,
    });

    const next = {
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
      numOfAdults: 3,
    };
    await expect(reserveOrder(next)).rejects.toThrow(/full/i);

    await release(held);
    await expect(reserveOrder(next)).resolves.toMatchObject({
      scheduleId: schedule.id,
    });
  });

  it.each(["created", "authorized", "captured"])(
    "keeps the hold while Razorpay reports a %s payment",
    async (status) => {
      const schedule = await sailing();
      const held = await reserveOrder({
        packageId: base.pkg.id,
        selectedScheduleDate: SOON,
        scheduleId: schedule.id,
      });
      razorpayMock.fetchPayments.mockResolvedValueOnce({
        entity: "collection",
        count: 1,
        items: [{ id: "pay_TEST", status }],
      });

      await expect(release(held)).resolves.toEqual({
        released: false,
        reason: "PAYMENT_IN_FLIGHT",
      });
      expect(await seatsConsumed(schedule.id)).toBe(2);
    },
  );

  it("releases when every attempt on the order failed", async () => {
    const schedule = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
    });
    razorpayMock.fetchPayments.mockResolvedValueOnce({
      entity: "collection",
      count: 2,
      items: [
        { id: "pay_TEST1", status: "failed" },
        { id: "pay_TEST2", status: "failed" },
      ],
    });

    await expect(release(held)).resolves.toEqual({ released: true });
    expect(await seatsConsumed(schedule.id)).toBe(0);
  });

  it("keeps the hold when Razorpay cannot be asked", async () => {
    const schedule = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
    });
    razorpayMock.fetchPayments.mockRejectedValueOnce(new Error("ECONNRESET"));

    await expect(release(held)).resolves.toEqual({
      released: false,
      reason: "RAZORPAY_UNAVAILABLE",
    });
    expect(await seatsConsumed(schedule.id)).toBe(2);
  });

  it("needs the order id the seats were held against", async () => {
    const schedule = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
    });

    await expect(
      release({ bookingId: held.bookingId, orderId: "order_SOMEONEELSE01" }),
    ).resolves.toEqual({ released: false, reason: "NOT_FOUND" });
    expect(await seatsConsumed(schedule.id)).toBe(2);
    expect(razorpayMock.fetchPayments).not.toHaveBeenCalled();
  });

  it("cannot touch a confirmed booking", async () => {
    const schedule = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
    });
    const paid = await deliverOrderPaid(held);
    expect(paid.result.status).toBe(200);

    await expect(release(held)).resolves.toEqual({
      released: false,
      reason: "NOT_HELD",
    });
    const row = await db.booking.findUniqueOrThrow({
      where: { id: held.bookingId },
    });
    expect(row.status).toBe("CONFIRMED");
    expect(await seatsConsumed(schedule.id)).toBe(2);
  });

  it("is a no-op the second time", async () => {
    const schedule = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
    });

    await expect(release(held)).resolves.toEqual({ released: true });
    await expect(release(held)).resolves.toEqual({
      released: false,
      reason: "NOT_HELD",
    });
  });

  it("still confirms a payment that lands after the release", async () => {
    const schedule = await sailing();
    const held = await reserveOrder({
      packageId: base.pkg.id,
      selectedScheduleDate: SOON,
      scheduleId: schedule.id,
    });
    await release(held);

    const paid = await deliverOrderPaid(held);

    expect(paid.result.status).toBe(200);
    const row = await db.booking.findUniqueOrThrow({
      where: { id: held.bookingId },
    });
    expect(row.status).toBe("CONFIRMED");
    expect(row.holdExpiresAt).toBeNull();
    expect(await seatsConsumed(schedule.id)).toBe(2);
  });
});
