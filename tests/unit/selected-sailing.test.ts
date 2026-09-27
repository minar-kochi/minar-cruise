/**
 * Which sailing the public booking page means, when a day holds more than one
 * departure of a package — and which departure a calendar day's cut-off is
 * measured against.
 *
 * Both used to be answered with the day's EARLIEST sailing (or the package's
 * default time), so a customer could never choose the 17:30 sailing on a day
 * that also had a 09:00, and a sailing an admin had moved to 23:00 was greyed
 * out from 07:00. Pure functions; `make test-matrix` runs them under six host
 * zones, which is what proves the day keys here are IST and not host-local.
 */
import { describe, expect, it } from "vitest";
import {
  dayKeyToDateColumn,
  istInstant,
  isWithinBookingWindow,
  type IstDayKey,
} from "@/lib/datetime";
import {
  isSailingOpenForBooking,
  pickSelectedSailing,
} from "@/lib/helpers/selectedSailing";
import {
  cutOffDepartureForDay,
  filterDateFromCalender,
  latestDepartureByDayOf,
} from "@/lib/utils";

const key = (s: string) => s as IstDayKey;
const DAY = key("2026-12-10");
const NEXT = key("2026-12-11");

const sailing = (id: string, day: IstDayKey, minutes: number) => ({
  id,
  day: dayKeyToDateColumn(day),
  startsAt: istInstant(day, minutes),
});

// Ordered by startsAt, as the month query returns them.
const MORNING = sailing("morning", DAY, 540);
const EVENING = sailing("evening", DAY, 1050);
const TOMORROW = sailing("tomorrow", NEXT, 540);
const MONTH = [MORNING, EVENING, TOMORROW];

describe("pickSelectedSailing", () => {
  it("honours the chosen sailing when it is on the selected day", () => {
    expect(
      pickSelectedSailing({
        schedules: MONTH,
        date: DAY,
        chosenScheduleId: "evening",
      })?.id,
    ).toBe("evening");
  });

  it("falls back to the day's first sailing when nothing is chosen", () => {
    expect(
      pickSelectedSailing({ schedules: MONTH, date: DAY, chosenScheduleId: null })
        ?.id,
    ).toBe("morning");
  });

  it("never carries a chosen id to another day", () => {
    // The stale-id guarantee: "evening" is on DAY, the customer is on NEXT.
    expect(
      pickSelectedSailing({
        schedules: MONTH,
        date: NEXT,
        chosenScheduleId: "evening",
      })?.id,
    ).toBe("tomorrow");
  });

  it("returns null for a day with no sailing, or no date", () => {
    expect(
      pickSelectedSailing({
        schedules: MONTH,
        date: key("2026-12-12"),
        chosenScheduleId: "evening",
      }),
    ).toBeNull();
    expect(
      pickSelectedSailing({ schedules: MONTH, date: null, chosenScheduleId: null }),
    ).toBeNull();
  });
});

describe("the calendar cut-off follows the day's sailings", () => {
  const RULE = {
    minLeadTimeHours: 2,
    minNewBookingCount: null,
    isBookableOnline: true,
    onlyScheduledSailings: false,
    maxBoatSeat: 150,
  };

  it("uses the LATEST sailing of a day, and the package default otherwise", () => {
    const latest = latestDepartureByDayOf(MONTH);
    expect(latest.get(DAY)?.getTime()).toBe(EVENING.startsAt.getTime());
    expect(
      cutOffDepartureForDay({
        dayKey: key("2026-12-12"),
        startMinutesIst: 540,
        latestDepartureByDay: latest,
      }).getTime(),
    ).toBe(istInstant(key("2026-12-12"), 540).getTime());
  });

  it("keeps a 23:00 sailing selectable after the package's 09:00 default has closed", () => {
    // A package that defaults to 09:00, with this day's sailing moved to 23:00.
    const late = sailing("late", DAY, 1380);
    const latest = latestDepartureByDayOf([late]);

    // 10:00 IST on the day: the 09:00 default closed at 07:00, the 23:00
    // sailing closes at 21:00. The server sells until 21:00.
    const now = istInstant(DAY, 600);
    expect(
      isWithinBookingWindow({
        departsAt: cutOffDepartureForDay({
          dayKey: DAY,
          startMinutesIst: 540,
          latestDepartureByDay: latest,
        }),
        minLeadTimeHours: 2,
        now,
      }),
    ).toBe(true);
    expect(
      isWithinBookingWindow({
        departsAt: istInstant(DAY, 540),
        minLeadTimeHours: 2,
        now,
      }),
    ).toBe(false);

    // And the calendar predicate itself, with the real clock: a day far
    // enough out is enabled either way, so this only asserts it stays wired.
    expect(
      filterDateFromCalender({
        date: new Date(2099, 0, 1),
        dateArray: [],
        AvailableDate: [],
        startMinutesIst: 540,
        latestDepartureByDay: latest,
        rule: RULE,
      }),
    ).toBe(false);
  });
});

describe("isSailingOpenForBooking", () => {
  const rule = { minLeadTimeHours: 2, maxBoatSeat: 10 };
  const now = istInstant(DAY, 600); // 10:00 IST
  const base = {
    scheduleStatus: "AVAILABLE",
    startsAt: istInstant(DAY, 1050), // 17:30
    Booking: [{ totalBooking: 4 }],
  };

  it("is open with seats left and before the cut-off", () =>
    expect(isSailingOpenForBooking(base, rule, now)).toBe(true));

  it("is closed when full", () =>
    expect(
      isSailingOpenForBooking(
        { ...base, Booking: [{ totalBooking: 4 }, { totalBooking: 6 }] },
        rule,
        now,
      ),
    ).toBe(false));

  it("is closed past its own cut-off", () =>
    expect(
      isSailingOpenForBooking(
        { ...base, startsAt: istInstant(DAY, 660) }, // 11:00, closed at 09:00
        rule,
        now,
      ),
    ).toBe(false));

  it("is closed when not AVAILABLE", () =>
    expect(
      isSailingOpenForBooking({ ...base, scheduleStatus: "BLOCKED" }, rule, now),
    ).toBe(false));
});
