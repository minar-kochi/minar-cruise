/**
 * The customer side of "a day can hold several sailings of one package".
 *
 *   1. Choosing the LATER of two sailings on one day. The public page used to
 *      derive its scheduleId as "the first sailing of the selected day", so the
 *      17:30 sailing next to a 09:00 one could not be chosen at all. The page
 *      now submits the id the customer picked; these pin that the server path
 *      honours it — including on the day itself, after the earlier sailing's
 *      cut-off has passed and only the later one is still sellable.
 *   2. `getUpcomingSailings`, the one-tap chips on an event cruise. They used
 *      to be filtered on `startsAt > now` alone, so sailings past their cut-off,
 *      sold-out sailings and sailings on a closed day were all offered.
 *
 * Clock control uses `toFake: ["Date"]` only, as in booking-cutoff.test.ts:
 * faking timers wholesale captures Prisma's own `setTimeout`s and hangs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { addDaysToKey, istInstant, istToday } from "@/lib/datetime";
import { resetDb, type Baseline } from "../helpers/db";
import {
  fillSeats,
  makeBooking,
  makeClosure,
  makeSchedule,
} from "../helpers/factories";
import { bookingInput, caller } from "../helpers/trpc";
import { razorpayMock } from "../setup/mocks";

/** Far enough out that only the tests that move the clock hit a cut-off. */
const DAY = addDaysToKey(istToday(), 30);

/** Minutes from IST midnight. */
const at = (hour: number, minute = 0) => hour * 60 + minute;

const MAX_SEATS = 10;

let base: Baseline;

beforeEach(async () => {
  // 09:00 IST default departure, 2h lead time, a 10-seat boat.
  base = await resetDb({ minLeadTimeHours: 2, maxBoatSeat: MAX_SEATS });
  razorpayMock.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The package default (09:00–13:00) plus a 17:30–18:30 sailing on `day`. */
async function twoSailingsOn(day = DAY) {
  const morning = await makeSchedule({
    day,
    packageId: base.pkg.id,
    packageStartMinutesIst: base.pkg.startMinutesIst,
    packageDurationMinutes: base.pkg.duration,
  });
  const evening = await makeSchedule({
    day,
    packageId: base.pkg.id,
    packageStartMinutesIst: base.pkg.startMinutesIst,
    packageDurationMinutes: base.pkg.duration,
    overrideStartMinutes: at(17, 30),
    overrideEndMinutes: at(18, 30),
  });
  return { morning, evening };
}

describe("choosing the later of two sailings on one day", () => {
  it("the month query offers both, earliest first — what the time picker lists", async () => {
    const { morning, evening } = await twoSailingsOn();

    const month = await caller.user.getSchedulesByPackageIdAndDate({
      packageId: base.pkg.id,
      date: DAY,
    });

    expect(month.schedules.map((s) => s.id)).toEqual([morning.id, evening.id]);
    expect(month.blockedScheduleDateArray).toHaveLength(0);
  });

  it("books the chosen 17:30 sailing, not the day's first", async () => {
    const { evening } = await twoSailingsOn();

    const res = await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: DAY,
        scheduleId: evening.id,
      }),
    );

    expect(res.scheduleId).toBe(evening.id);
    const booking = await db.booking.findFirstOrThrow({
      where: { razorpayOrderId: res.order.id },
    });
    expect(booking.scheduleId).toBe(evening.id);
  });

  it("on the day itself, after 09:00 has closed, the 17:30 is still sold when chosen", async () => {
    const { morning, evening } = await twoSailingsOn();

    // 08:00 IST: the 09:00 sailing closed at 07:00, the 17:30 closes at 15:30.
    // This is the day the calendar now keeps selectable (it gates on the
    // day's LATEST sailing) — so choosing the later one must actually work.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(istInstant(DAY, at(8)));

    await expect(
      caller.user.createRazorPayIntent(
        bookingInput({
          packageId: base.pkg.id,
          selectedScheduleDate: DAY,
          scheduleId: morning.id,
        }),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const res = await caller.user.createRazorPayIntent(
      bookingInput({
        packageId: base.pkg.id,
        selectedScheduleDate: DAY,
        scheduleId: evening.id,
      }),
    );
    expect(res.scheduleId).toBe(evening.id);
  });
});

describe("getUpcomingSailings — the one-tap chips", () => {
  it("drops a sailing past its cut-off, marks full and closed-day ones", async () => {
    const pastCutoff = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    }); // 09:00 on DAY

    const full = await makeSchedule({
      day: addDaysToKey(DAY, 1),
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await fillSeats(full.id, MAX_SEATS);

    // A closure elsewhere on the day greys the whole day on the calendar; the
    // chip must agree rather than offer it.
    const closedDay = addDaysToKey(DAY, 2);
    await makeClosure({ day: closedDay, startMinutes: at(20), endMinutes: at(22) });
    const onClosedDay = await makeSchedule({
      day: closedDay,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    const open = await makeSchedule({
      day: addDaysToKey(DAY, 3),
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });

    // 08:00 IST on DAY: the 09:00 sailing has not departed — the old filter
    // (`startsAt > now`) would still list it — but it closed at 07:00.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(istInstant(DAY, at(8)));

    const upcoming = await caller.user.getUpcomingSailings({
      packageId: base.pkg.id,
    });

    expect(upcoming.map((u) => u.id)).not.toContain(pastCutoff.id);
    expect(upcoming.map((u) => [u.id, u.status])).toEqual([
      [full.id, "full"],
      [onClosedDay.id, "blocked"],
      [open.id, "open"],
    ]);
  });

  it("a lapsed hold does not make a chip full — same seat rule as the calendar", async () => {
    const s = await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    });
    await makeBooking({
      scheduleId: s.id,
      numOfAdults: MAX_SEATS,
      status: "RESERVED",
      holdExpiresAt: new Date(Date.now() - 60_000),
    });

    const [chip] = await caller.user.getUpcomingSailings({
      packageId: base.pkg.id,
    });
    expect(chip).toMatchObject({ id: s.id, status: "open" });
  });

  it("a sailing past its cut-off does not use up one of the six places", async () => {
    await makeSchedule({
      day: DAY,
      packageId: base.pkg.id,
      packageStartMinutesIst: base.pkg.startMinutesIst,
      packageDurationMinutes: base.pkg.duration,
    }); // 09:00 on DAY — past cut-off at 08:00
    const later: { id: string }[] = [];
    for (let i = 1; i <= 6; i++) {
      later.push(
        await makeSchedule({
          day: addDaysToKey(DAY, i),
          packageId: base.pkg.id,
          packageStartMinutesIst: base.pkg.startMinutesIst,
          packageDurationMinutes: base.pkg.duration,
        }),
      );
    }

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(istInstant(DAY, at(8)));

    const upcoming = await caller.user.getUpcomingSailings({
      packageId: base.pkg.id,
    });
    expect(upcoming.map((u) => u.id)).toEqual(later.map((s) => s.id));
  });
});
