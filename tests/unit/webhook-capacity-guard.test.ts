/**
 * The arithmetic behind the payment-time capacity check.
 *
 * Kept pure and unit-tested because every mistake available here is a quiet one:
 * counting the wrong set of passengers, treating a full boat as an oversold one,
 * or coercing a string seat count into nonsense. None of those would throw — the
 * booking would still be written and the alert simply would not fire, which is
 * indistinguishable from "everything is fine".
 */
import { describe, expect, it } from "vitest";
import {
  assessScheduleAtPayment,
  describeAssessment,
} from "@/app/api/webhook/v2/razorpay/capacity-guard";

const base = {
  adultCount: 2,
  childCount: 0,
  babyCount: 0,
  seatsAlreadyBooked: 0,
  maxBoatSeat: 10,
  scheduleStatus: "AVAILABLE",
};

describe("capacity", () => {
  it("passes a party that fits", () => {
    const a = assessScheduleAtPayment({ ...base, seatsAlreadyBooked: 3 });
    expect(a.anomalies).toEqual([]);
    expect(a.overBy).toBe(0);
    expect(a.seatsAfter).toBe(5);
  });

  it("treats a boat filled exactly to capacity as fine, not oversold", () => {
    // The off-by-one that would alert on every sold-out sailing.
    const a = assessScheduleAtPayment({ ...base, seatsAlreadyBooked: 8 });
    expect(a.seatsAfter).toBe(10);
    expect(a.anomalies).toEqual([]);
  });

  it("flags the first seat past capacity", () => {
    const a = assessScheduleAtPayment({ ...base, seatsAlreadyBooked: 9 });
    expect(a.seatsAfter).toBe(11);
    expect(a.overBy).toBe(1);
    expect(a.anomalies).toContain("OVERSOLD");
  });

  it("reports how far over, so an admin knows how many people to move", () => {
    const a = assessScheduleAtPayment({
      ...base,
      adultCount: 5,
      seatsAlreadyBooked: 8,
    });
    expect(a.overBy).toBe(3);
  });

  /**
   * The disagreement that would make this guard useless.
   *
   * `totalBookedSeats` sums the `totalBooking` Prisma extension — adults +
   * children + infants — and the order-time gate compares against that same
   * total. Counting only the BILLABLE pair here (infants are free) would let an
   * infant-heavy party sail past the check the guard is meant to be backing up.
   */
  it("counts infants as seats, matching the order-time check", () => {
    const a = assessScheduleAtPayment({
      ...base,
      adultCount: 1,
      childCount: 1,
      babyCount: 2,
      seatsAlreadyBooked: 7,
    });
    expect(a.seatsRequested).toBe(4);
    expect(a.seatsAfter).toBe(11);
    expect(a.anomalies).toContain("OVERSOLD");
  });
});

describe("seat counts arriving as strings", () => {
  /**
   * Razorpay returns note VALUES AS STRINGS however they were sent. The types
   * claim `number` and the fixtures round-trip the object we built, so the suite
   * sees numbers and production sees strings — the classic shape of a bug that
   * only exists in production.
   */
  it("coerces string counts rather than concatenating them", () => {
    const a = assessScheduleAtPayment({
      ...base,
      adultCount: "2",
      childCount: "1",
      babyCount: "0",
      seatsAlreadyBooked: 0,
    });
    // "2" + "1" + "0" would be "210". This is the whole point.
    expect(a.seatsRequested).toBe(3);
    expect(a.anomalies).toEqual([]);
  });

  it("treats a missing count as zero without flagging it", () => {
    // Older notes predate babyCount; absent is legitimately zero.
    const a = assessScheduleAtPayment({
      ...base,
      adultCount: "2",
      childCount: undefined,
      babyCount: null,
    });
    expect(a.seatsRequested).toBe(2);
    expect(a.anomalies).not.toContain("UNPARSEABLE_SEAT_COUNT");
  });

  it("flags a count it cannot parse instead of quietly reading it as zero", () => {
    // Zero would hide exactly the oversell this exists to find.
    const a = assessScheduleAtPayment({ ...base, adultCount: "two" });
    expect(a.anomalies).toContain("UNPARSEABLE_SEAT_COUNT");
  });

  it("flags a fractional count", () => {
    const a = assessScheduleAtPayment({ ...base, adultCount: "1.5" });
    expect(a.anomalies).toContain("UNPARSEABLE_SEAT_COUNT");
  });

  it("flags a negative count", () => {
    const a = assessScheduleAtPayment({ ...base, adultCount: "-3" });
    expect(a.anomalies).toContain("UNPARSEABLE_SEAT_COUNT");
  });
});

describe("slot status", () => {
  it.each(["BLOCKED", "EXCLUSIVE", "MAINTENANCE"])(
    "flags a %s slot the customer paid for anyway",
    (scheduleStatus) => {
      const a = assessScheduleAtPayment({ ...base, scheduleStatus });
      expect(a.anomalies).toContain("SLOT_NOT_BOOKABLE");
    },
  );

  it("does not flag an AVAILABLE slot", () => {
    expect(assessScheduleAtPayment(base).anomalies).toEqual([]);
  });

  it("reports both anomalies when a closed slot is also oversold", () => {
    const a = assessScheduleAtPayment({
      ...base,
      seatsAlreadyBooked: 10,
      scheduleStatus: "BLOCKED",
    });
    expect(a.anomalies).toEqual(
      expect.arrayContaining(["OVERSOLD", "SLOT_NOT_BOOKABLE"]),
    );
  });
});

describe("describeAssessment", () => {
  it("leads with a greppable prefix, which is the ops query", () => {
    const a = assessScheduleAtPayment({ ...base, seatsAlreadyBooked: 9 });
    const text = describeAssessment(a, "sch_123");
    expect(text.startsWith("[OVERSOLD]")).toBe(true);
    expect(text).toContain("sch_123");
    expect(text).toContain("11/10");
    expect(text).toContain("+1");
  });

  it("names the status for a closed slot", () => {
    const a = assessScheduleAtPayment({ ...base, scheduleStatus: "BLOCKED" });
    expect(describeAssessment(a, "sch_123")).toMatch(
      /\[SLOT_NOT_BOOKABLE\].*BLOCKED/,
    );
  });

  it("joins multiple anomalies into one line", () => {
    const a = assessScheduleAtPayment({
      ...base,
      seatsAlreadyBooked: 10,
      scheduleStatus: "BLOCKED",
    });
    const text = describeAssessment(a, "sch_123");
    expect(text).toContain("[OVERSOLD]");
    expect(text).toContain("[SLOT_NOT_BOOKABLE]");
  });

  it("is empty when there is nothing wrong, so the happy path writes nothing", () => {
    expect(describeAssessment(assessScheduleAtPayment(base), "sch_123")).toBe("");
  });
});
