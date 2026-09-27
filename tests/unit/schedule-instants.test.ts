/**
 * Assertions for `deriveScheduleInstants` — the single write-time rule that turns
 * (day, package times, admin overrides) into the `startsAt`/`endsAt` instants
 * every screen renders. Ported from scripts/assert-schedule-instants.ts.
 *
 * The row counts in the headings are real production counts: this is the rule
 * that had to reproduce 748 existing schedules exactly during the backfill.
 */
import { describe, expect, it } from "vitest";
import { formatIstRange, istDayKeyOf, type IstDayKey } from "@/lib/datetime";
import { deriveScheduleInstants } from "@/lib/helpers/scheduleInstants";
import { MAX_SAILING_MINUTES } from "@/lib/helpers/scheduleOverlap";

const key = (s: string) => s as IstDayKey;

describe("AVAILABLE — inherits the package's departure (495 prod rows)", () => {
  const inherited = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 540, // 09:00 breakfast
    packageDurationMinutes: 120,
  });

  it("startsAt = 09:00 IST", () =>
    expect(inherited.startsAt).toEqual(new Date("2026-08-16T03:30:00.000Z")));
  it("endsAt = 11:00 IST", () =>
    expect(inherited.endsAt).toEqual(new Date("2026-08-16T05:30:00.000Z")));
  it("not flagged as overridden", () => expect(inherited.isTimeOverridden).toBe(false));
});

describe("EXCLUSIVE — explicit override wins over the package (23 prod rows)", () => {
  const override = deriveScheduleInstants({
    day: key("2025-11-11"),
    packageStartMinutesIst: 1020, // package says 17:00
    packageDurationMinutes: 240,
    overrideStartMinutes: 780, // admin says 13:00
    overrideEndMinutes: 900,
  });

  it("startsAt follows the override", () =>
    expect(override.startsAt).toEqual(new Date("2025-11-11T07:30:00.000Z")));
  it("endsAt follows the override", () =>
    expect(override.endsAt).toEqual(new Date("2025-11-11T09:30:00.000Z")));
  it("marked as overridden", () => expect(override.isTimeOverridden).toBe(true));

  // 16:30 — an afternoon override. As the string "4:30:PM" this was the case the
  // two validators disagreed about: moment's strict `hh:mm:A` rejected the
  // unpadded hour that the parser accepted, so the admin's time was silently
  // dropped and the slot rendered as a bare " - ". A minute count has no padding
  // to disagree about.
  const unpadded = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 540,
    packageDurationMinutes: 120,
    overrideStartMinutes: 990, // 16:30
    overrideEndMinutes: 1110,
  });

  it("unpadded override parses", () =>
    expect(unpadded.startsAt).toEqual(new Date("2026-08-16T11:00:00.000Z")));
  it("unpadded override resolves a return", () =>
    expect(unpadded.endsAt).toEqual(new Date("2026-08-16T13:00:00.000Z")));
});

describe("BLOCKED — no package, no override, no sailing (229 prod rows)", () => {
  const blocked = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: null,
    packageDurationMinutes: null,
  });

  it("startsAt stays NULL", () => expect(blocked.startsAt).toBeNull());
  it("endsAt stays NULL", () => expect(blocked.endsAt).toBeNull());
  it("not overridden", () => expect(blocked.isTimeOverridden).toBe(false));
});

describe("Midnight crossing — production row 2025-11-23 22:00 -> 00:00", () => {
  const crossing = deriveScheduleInstants({
    day: key("2025-11-23"),
    packageStartMinutesIst: 1020,
    packageDurationMinutes: 240,
    overrideStartMinutes: 1320, // 22:00
    overrideEndMinutes: 0, // midnight — 0 must count as an override, not as absent
  });

  it("departs on the 23rd", () =>
    expect(istDayKeyOf(crossing.startsAt!)).toBe("2025-11-23"));
  it("returns on the 24th", () => expect(istDayKeyOf(crossing.endsAt!)).toBe("2025-11-24"));
  it("endsAt is after startsAt", () =>
    expect(crossing.endsAt! > crossing.startsAt!).toBe(true));
  it("renders with the (+1) marker", () =>
    expect(formatIstRange(crossing.startsAt, crossing.endsAt)).toBe(
      "10:00 PM – 12:00 AM (+1)",
    ));
});

describe("No ceiling — a return before its departure is always the next IST day", () => {
  /**
   * There used to be a MAX_CRUISE_MINUTES = 360 ceiling here. Over it, a return
   * that appeared to precede its departure was treated as a typo and `endsAt`
   * came back null — which is illegal on a non-BLOCKED row
   * (`Schedule_instants_present`), so the admin dashboard answered a legitimate
   * overnight cruise with an opaque 500 from a constraint violation. Two
   * times-of-day cannot tell "overnight" from "typo", so we no longer guess.
   *
   * A genuine typo now becomes a long sailing rather than an error, and
   * `findOverlappingSchedule` is what catches it — a window that long collides
   * with almost anything else on the calendar.
   */
  const longWrap = deriveScheduleInstants({
    day: key("2025-11-13"),
    packageStartMinutesIst: 1020,
    packageDurationMinutes: 240,
    overrideStartMinutes: 1380, // 23:00
    overrideEndMinutes: 900, // 15:00 — 16h, once refused outright
  });

  it("startsAt is resolved", () =>
    expect(longWrap.startsAt).toEqual(new Date("2025-11-13T17:30:00.000Z")));
  it("endsAt rolls to the next IST day", () =>
    expect(longWrap.endsAt).toEqual(new Date("2025-11-14T09:30:00.000Z")));

  // The old ceiling's boundary, kept as the regression guard: 6h and 6h01m are
  // now indistinguishable, where they used to be legal-vs-refused.
  const atOldCeiling = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 0,
    packageDurationMinutes: 0,
    overrideStartMinutes: 1320, // 22:00
    overrideEndMinutes: 240, // 04:00 -> span exactly 360
  });

  it("6h crosses midnight", () =>
    expect(istDayKeyOf(atOldCeiling.endsAt!)).toBe("2026-08-17"));

  const overOldCeiling = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 0,
    packageDurationMinutes: 0,
    overrideStartMinutes: 1320, // 22:00
    overrideEndMinutes: 241, // span 361 — one minute over the old ceiling
  });

  it("6h01m also crosses midnight, no longer refused", () =>
    expect(overOldCeiling.endsAt).toEqual(new Date("2026-08-16T22:31:00.000Z")));
});

describe("The reported failure — LUNCH 2026-08-25, 23:00 -> 08:25", () => {
  // This exact input returned "Something went wrong, Please try again. and
  // report to developer." The wrap was 565 minutes, over the 360 ceiling, so
  // endsAt came back null and Postgres rejected the write with a 23514 the
  // router then discarded unlogged.
  const overnight = deriveScheduleInstants({
    day: key("2026-08-25"),
    packageStartMinutesIst: 720, // Lunch cruise, 12:00
    packageDurationMinutes: 120,
    overrideStartMinutes: 1380, // 23:00
    overrideEndMinutes: 505, // 08:25
  });

  it("departs on the 25th", () =>
    expect(istDayKeyOf(overnight.startsAt!)).toBe("2026-08-25"));
  it("returns on the 26th", () =>
    expect(istDayKeyOf(overnight.endsAt!)).toBe("2026-08-26"));
  it("is a 565-minute sailing", () =>
    expect(
      (overnight.endsAt!.getTime() - overnight.startsAt!.getTime()) / 60_000,
    ).toBe(565));
  it("counts as an override", () =>
    expect(overnight.isTimeOverridden).toBe(true));
  it("renders with the (+1) marker", () =>
    expect(formatIstRange(overnight.startsAt, overnight.endsAt)).toBe(
      "11:00 PM – 8:25 AM (+1)",
    ));
});

describe("The span bound MAX_SAILING_MINUTES depends on", () => {
  /**
   * `findOverlappingSchedule` sizes its index scan on the claim that no window
   * exceeds 1440 minutes. These are the two inputs that reach that maximum; if
   * either stops doing so, the proof in scheduleOverlap.ts has drifted.
   */
  const longestPackage = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 1439, // 23:59, the largest the CHECK allows
    packageDurationMinutes: 1440, // the largest Package_duration_range allows
  });

  it("the longest package sails exactly 1440 minutes", () =>
    expect(
      (longestPackage.endsAt!.getTime() - longestPackage.startsAt!.getTime()) /
        60_000,
    ).toBe(MAX_SAILING_MINUTES));
  it("and lands on the following IST day", () =>
    expect(istDayKeyOf(longestPackage.endsAt!)).toBe("2026-08-17"));

  // end === start wraps a full day. The refine in ScheduleValidtor.ts rejects
  // this at the wire, so it should never reach a write — pinned here so the
  // derivation's behaviour is a decision rather than an accident.
  const fullDay = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 540,
    packageDurationMinutes: 120,
    overrideStartMinutes: 600,
    overrideEndMinutes: 600,
  });

  it("end === start is a 24-hour wrap", () =>
    expect(
      (fullDay.endsAt!.getTime() - fullDay.startsAt!.getTime()) / 60_000,
    ).toBe(MAX_SAILING_MINUTES));
});

describe("Partial / malformed input", () => {
  const halfOverride = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 540,
    packageDurationMinutes: 120,
    overrideStartMinutes: 600, // 10:00
    overrideEndMinutes: null, // only a start was set
  });

  it("half override starts at the override", () =>
    expect(halfOverride.startsAt).toEqual(new Date("2026-08-16T04:30:00.000Z")));
  it("half override ends via package duration", () =>
    expect(halfOverride.endsAt).toEqual(new Date("2026-08-16T06:30:00.000Z")));
  it("half override is NOT 'overridden'", () =>
    expect(halfOverride.isTimeOverridden).toBe(false));

  const garbage = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 540,
    packageDurationMinutes: 120,
    overrideStartMinutes: NaN,
    overrideEndMinutes: 9999,
  });

  it("out-of-range override falls back to the package", () =>
    expect(garbage.startsAt).toEqual(new Date("2026-08-16T03:30:00.000Z")));

  const badDay = deriveScheduleInstants({
    day: "2026-02-30",
    packageStartMinutesIst: 540,
    packageDurationMinutes: 120,
  });

  it("an impossible day yields no instants", () => expect(badDay.startsAt).toBeNull());
});

describe("Midnight as an override — a state the string format could not express", () => {
  // 0 is a legal departure AND falsy. A `||` anywhere in the override path turns
  // it into "absent" and silently inherits the package's 09:00 instead. The old
  // "12:00:AM" string was truthy, so this bug was unreachable before the wire
  // format became numeric — which is exactly why it is asserted here.
  const midnightDeparture = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 540, // package says 09:00
    packageDurationMinutes: 120,
    overrideStartMinutes: 0, // admin says midnight
    overrideEndMinutes: 180, // returning 03:00
  });

  it("midnight override is honoured, not inherited", () =>
    expect(midnightDeparture.startsAt).toEqual(
      new Date("2026-08-15T18:30:00.000Z"), // 2026-08-16 00:00 IST
    ));
  it("midnight departure is on the right IST day", () =>
    expect(istDayKeyOf(midnightDeparture.startsAt!)).toBe("2026-08-16"));
  it("midnight override counts as overridden", () =>
    expect(midnightDeparture.isTimeOverridden).toBe(true));

  // The end-time mirror: 0 as an END means midnight of the NEXT day, which is
  // the crossing case already covered above — assert it did not collapse to
  // "absent".
  const midnightReturn = deriveScheduleInstants({
    day: key("2026-08-16"),
    packageStartMinutesIst: 1320,
    packageDurationMinutes: 60,
    overrideStartMinutes: 1320, // 22:00
    overrideEndMinutes: 0, // 00:00 next day, NOT "no override"
  });

  it("midnight return crosses the day", () =>
    expect(istDayKeyOf(midnightReturn.endsAt!)).toBe("2026-08-17"));
  it("midnight return counts as overridden", () =>
    expect(midnightReturn.isTimeOverridden).toBe(true));
});

describe("The day-match invariant the CHECK constraint enforces", () => {
  // (startsAt AT TIME ZONE 'Asia/Kolkata')::date must equal `day`, for every
  // hour of the day — including the ones that fall on a different UTC date.
  it.each([0, 1, 330, 540, 1050, 1439])(
    "startsAt at %imin is still 2026-08-16 in IST",
    (minutes) => {
      const r = deriveScheduleInstants({
        day: key("2026-08-16"),
        packageStartMinutesIst: minutes,
        packageDurationMinutes: 60,
      });
      expect(istDayKeyOf(r.startsAt!)).toBe("2026-08-16");
    },
  );
});
