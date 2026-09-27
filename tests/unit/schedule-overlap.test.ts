/**
 * The pure half of overlap detection — the interval predicate, the scan bound
 * the Prisma query is sized on, and the message an admin actually reads.
 *
 * Kept database-free so it runs in the `unit` project, which means the message
 * rendering goes through `make test-matrix`: it formats instants, and this
 * repo's claim is that date output is identical under any host timezone and
 * locale.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_SAILING_MINUTES,
  MAX_SAILING_MS,
  formatScheduleConflictMessage,
  intervalsOverlap,
  overlapScanFloor,
} from "@/lib/helpers/scheduleOverlap";

/** 2026-08-25, `h:mm` IST, as the UTC instant the column would hold. */
const ist = (hour: number, minute = 0, day = 25) =>
  new Date(Date.UTC(2026, 7, day, hour - 5, minute - 30));

const window = (fromHour: number, toHour: number, day = 25) => ({
  startsAt: ist(fromHour, 0, day),
  endsAt: ist(toHour, 0, day),
});

describe("intervalsOverlap — half-open [start, end)", () => {
  const breakfast = window(10, 12);

  it("disjoint, earlier", () =>
    expect(intervalsOverlap(window(6, 8), breakfast)).toBe(false));
  it("disjoint, later", () =>
    expect(intervalsOverlap(window(14, 16), breakfast)).toBe(false));

  // The reason the interval is half-open rather than closed: back-to-back
  // sailings are how the boat is actually run, not a clash.
  it("touching at the end is NOT a clash", () =>
    expect(intervalsOverlap(window(12, 14), breakfast)).toBe(false));
  it("touching at the start is NOT a clash", () =>
    expect(intervalsOverlap(window(8, 10), breakfast)).toBe(false));

  it("straddles the start", () =>
    expect(intervalsOverlap(window(9, 11), breakfast)).toBe(true));
  it("straddles the end", () =>
    expect(intervalsOverlap(window(11, 13), breakfast)).toBe(true));
  it("contained within", () =>
    expect(intervalsOverlap(window(10, 11), breakfast)).toBe(true));
  it("contains the other", () =>
    expect(intervalsOverlap(window(8, 14), breakfast)).toBe(true));
  it("identical windows clash", () =>
    expect(intervalsOverlap(breakfast, breakfast)).toBe(true));
  it("is symmetric", () =>
    expect(intervalsOverlap(breakfast, window(11, 13))).toBe(
      intervalsOverlap(window(11, 13), breakfast),
    ));

  // The case a same-day check misses, and the reason the query scans back a
  // full day rather than filtering on `day`.
  it("an overnight sailing clashes with the next morning", () =>
    expect(
      intervalsOverlap(
        { startsAt: ist(23, 0, 25), endsAt: ist(8, 25, 26) },
        window(7, 9, 26),
      ),
    ).toBe(true));
});

describe("The scan bound", () => {
  /**
   * A contract with the query planner, not a preference. `findOverlappingSchedule`
   * only finds a conflict whose departure is within this much of the new one, so
   * if a longer window ever becomes derivable the query starts missing clashes
   * silently. See the proof in scheduleOverlap.ts.
   */
  it("is 24 hours", () => expect(MAX_SAILING_MINUTES).toBe(1440));
  it("in milliseconds", () => expect(MAX_SAILING_MS).toBe(86_400_000));

  it("the floor is exactly one span earlier", () =>
    expect(overlapScanFloor(ist(23))).toEqual(ist(23, 0, 24)));
});

describe("formatScheduleConflictMessage", () => {
  const message = formatScheduleConflictMessage({
    // A @db.Date column: UTC midnight, which is what dayKeyOfDateColumn expects.
    day: new Date("2026-08-25T00:00:00.000Z"),
    scheduleStatus: "AVAILABLE",
    startsAt: ist(10),
    endsAt: ist(12),
    Package: { title: "Breakfast cruise" },
  });

  it("names the clashing package", () =>
    expect(message).toContain("Breakfast cruise"));
  it("names the day, because an overnight clash lands on another date", () =>
    expect(message).toContain("25th of Aug"));
  it("names the window", () =>
    expect(message).toContain("10:00 AM – 12:00 PM"));

  it("marks a clash that crosses midnight", () =>
    expect(
      formatScheduleConflictMessage({
        day: new Date("2026-08-25T00:00:00.000Z"),
        scheduleStatus: "AVAILABLE",
        startsAt: ist(23, 0, 25),
        endsAt: ist(8, 25, 26),
        Package: { title: "Lunch cruise" },
      }),
    ).toContain("11:00 PM – 8:25 AM (+1)"));

  it("survives a schedule whose package was deleted", () =>
    expect(
      formatScheduleConflictMessage({
        day: new Date("2026-08-25T00:00:00.000Z"),
        scheduleStatus: "AVAILABLE",
        startsAt: ist(19),
        endsAt: ist(21),
        // Schedule.packageId is nullable — ON DELETE SET NULL.
        Package: null,
      }),
    ).toContain("another package"));

  /**
   * A closure has no package, so "clashes with another package" would send an
   * admin looking for a sailing that does not exist. Added by
   * 2026-08-decouple-slots, when BLOCKED rows started carrying real windows and
   * became things a new sailing can actually collide with.
   */
  describe("closures read as closures, not as packages", () => {
    const closure = formatScheduleConflictMessage({
      day: new Date("2026-08-25T00:00:00.000Z"),
      scheduleStatus: "BLOCKED",
      startsAt: ist(20),
      endsAt: ist(22),
      Package: null,
    });

    it("says the boat is closed", () =>
      expect(closure).toContain("closed"));
    it("does not blame another package", () =>
      expect(closure).not.toContain("another package"));
    it("still names the day and window", () => {
      expect(closure).toContain("25th of Aug");
      expect(closure).toContain("8:00 PM – 10:00 PM");
    });
  });
});
