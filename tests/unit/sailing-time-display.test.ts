/**
 * Assertions for `resolveSailingTimeDisplay` — what the package page's "Time"
 * card prints for one (package, date).
 *
 * The bug this exists to prevent: the card used to render the package default
 * and nothing else, so a breakfast sailing an admin had moved to 10:00–12:00
 * for one date still advertised 9:00–11:00. Every case below is written as a
 * golden string, because a wrong label is not a type error.
 *
 * These must hold under any host TZ — the resolver compares
 * `istMinutesOfInstant` against a stored minute-of-day, and a host-timezone bug
 * in that comparison is invisible under `TZ=UTC`. `make test-matrix` is what
 * sees it.
 */
import { describe, expect, it } from "vitest";
import { EMPTY_DISPLAY } from "@/lib/datetime";
import { resolveSailingTimeDisplay } from "@/lib/helpers/sailingTimeDisplay";

/** Breakfast: departs 09:00 IST, sails two hours. */
const BREAKFAST = {
  packageStartMinutesIst: 540,
  packageDurationMinutes: 120,
} as const;

describe("no usable schedule — falls back to the package default", () => {
  it("schedule omitted", () =>
    expect(resolveSailingTimeDisplay(BREAKFAST)).toEqual({
      label: "9:00 AM – 11:00 AM",
      isRevised: false,
      usualLabel: "9:00 AM – 11:00 AM",
    }));

  it("schedule null", () =>
    expect(
      resolveSailingTimeDisplay({ ...BREAKFAST, schedule: null }),
    ).toEqual({
      label: "9:00 AM – 11:00 AM",
      isRevised: false,
      usualLabel: "9:00 AM – 11:00 AM",
    }));

  // A BLOCKED row is stored TIMELESS — there is no sailing to describe.
  it("both instants null (BLOCKED)", () =>
    expect(
      resolveSailingTimeDisplay({
        ...BREAKFAST,
        schedule: { startsAt: null, endsAt: null },
      }),
    ).toEqual({
      label: "9:00 AM – 11:00 AM",
      isRevised: false,
      usualLabel: "9:00 AM – 11:00 AM",
    }));

  // `deriveScheduleInstants` returns a null endsAt for a duration it refuses to
  // guess at. Printing a half-range would be worse than printing the default.
  it("endsAt null", () =>
    expect(
      resolveSailingTimeDisplay({
        ...BREAKFAST,
        schedule: {
          startsAt: new Date("2026-09-12T03:30:00.000Z"),
          endsAt: null,
        },
      }),
    ).toEqual({
      label: "9:00 AM – 11:00 AM",
      isRevised: false,
      usualLabel: "9:00 AM – 11:00 AM",
    }));
});

describe("schedule matches the package default", () => {
  const resolved = resolveSailingTimeDisplay({
    ...BREAKFAST,
    schedule: {
      startsAt: new Date("2026-09-12T03:30:00.000Z"), // 09:00 IST
      endsAt: new Date("2026-09-12T05:30:00.000Z"), // 11:00 IST
    },
  });

  it("prints the same label", () =>
    expect(resolved.label).toBe("9:00 AM – 11:00 AM"));
  it("is not flagged as revised", () => expect(resolved.isRevised).toBe(false));
});

describe("admin moved the sailing — the reported bug", () => {
  const resolved = resolveSailingTimeDisplay({
    ...BREAKFAST,
    schedule: {
      startsAt: new Date("2026-09-12T04:30:00.000Z"), // 10:00 IST
      endsAt: new Date("2026-09-12T06:30:00.000Z"), // 12:00 IST
    },
  });

  it("prints the overridden time, not the 9:00 default", () =>
    expect(resolved.label).toBe("10:00 AM – 12:00 PM"));
  it("is flagged as revised", () => expect(resolved.isRevised).toBe(true));
});

/**
 * `Schedule.isTimeOverridden` is only set when BOTH override minutes were
 * supplied, so this shape carries a shifted departure with the flag false —
 * which is why the resolver compares instants instead of reading the flag.
 */
describe("start-only shift — the case isTimeOverridden misses", () => {
  const resolved = resolveSailingTimeDisplay({
    ...BREAKFAST,
    schedule: {
      startsAt: new Date("2026-09-12T04:30:00.000Z"), // 10:00 IST
      endsAt: new Date("2026-09-12T06:30:00.000Z"), // 10:00 + the 120m duration
    },
  });

  it("still reads as revised", () => expect(resolved.isRevised).toBe(true));
});

describe("end-only shift", () => {
  const resolved = resolveSailingTimeDisplay({
    ...BREAKFAST,
    schedule: {
      startsAt: new Date("2026-09-12T03:30:00.000Z"), // 09:00 IST, the default
      endsAt: new Date("2026-09-12T06:30:00.000Z"), // 12:00 IST, an hour longer
    },
  });

  it("prints the real return time", () =>
    expect(resolved.label).toBe("9:00 AM – 12:00 PM"));
  it("reads as revised", () => expect(resolved.isRevised).toBe(true));
});

/**
 * `SelectedSailingCard` reads the package defaults off the client store, which
 * is seeded from the `/search` package list and can be empty. It must not print
 * "12:00 AM – 12:00 AM" when that happens.
 */
describe("no package defaults available", () => {
  it("nothing to show at all", () =>
    expect(resolveSailingTimeDisplay({})).toEqual({
      label: EMPTY_DISPLAY,
      isRevised: false,
      usualLabel: EMPTY_DISPLAY,
    }));

  it("still prints the schedule when there is one", () =>
    expect(
      resolveSailingTimeDisplay({
        schedule: {
          startsAt: new Date("2026-09-12T04:30:00.000Z"),
          endsAt: new Date("2026-09-12T06:30:00.000Z"),
        },
      }),
    ).toEqual({
      label: "10:00 AM – 12:00 PM",
      isRevised: false,
      usualLabel: EMPTY_DISPLAY,
    }));
});

/**
 * The old `formatIstMinutes(start) - formatIstMinutes(start + duration)` pair
 * wrapped past midnight silently, so a late dinner cruise appeared to end
 * before it began. `formatIstRange` marks the day roll.
 */
describe("sailing that crosses midnight", () => {
  const resolved = resolveSailingTimeDisplay({
    packageStartMinutesIst: 1320, // 22:00 IST
    packageDurationMinutes: 180, // returns 01:00 the next IST day
    schedule: {
      startsAt: new Date("2026-09-12T16:30:00.000Z"), // 22:00 IST on the 12th
      endsAt: new Date("2026-09-12T19:30:00.000Z"), // 01:00 IST on the 13th
    },
  });

  it("marks the day roll", () =>
    expect(resolved.label).toBe("10:00 PM – 1:00 AM (+1)"));
  it("is not revised — this is the package's own schedule", () =>
    expect(resolved.isRevised).toBe(false));

  // No sailing yet: the label comes from the package default alone, which used
  // to print "11:00 PM – 2:30 AM" with nothing saying which night it returns.
  it("marks the day roll on the package default too", () =>
    expect(
      resolveSailingTimeDisplay({
        packageStartMinutesIst: 1380, // 23:00 IST
        packageDurationMinutes: 210, // returns 02:30 the next IST day
        schedule: null,
      }).label,
    ).toBe("11:00 PM – 2:30 AM (+1)"));
});

/**
 * `usualLabel` is what the amber caption in `SelectedSailingCard` and the
 * header's hover title read to explain the difference. It is the PACKAGE's
 * time, never the schedule's — mixing the two would have the caption say the
 * cruise usually sails at the very hour it was moved to.
 */
describe("usualLabel", () => {
  it("stays on the package default when the sailing was moved", () =>
    expect(
      resolveSailingTimeDisplay({
        ...BREAKFAST,
        schedule: {
          startsAt: new Date("2026-09-12T04:30:00.000Z"),
          endsAt: new Date("2026-09-12T06:30:00.000Z"),
        },
      }).usualLabel,
    ).toBe("9:00 AM – 11:00 AM"));
});
