/**
 * Whether two sailings can share the water, and how to say so to an admin.
 *
 * Until this existed, the only collision rule was one Schedule row per
 * `(day, schedulePackage)`. That stops a second BREAKFAST on the 25th; it does
 * not notice that a BREAKFAST 10:00–12:00 and a LUNCH 11:00–13:00 put the same
 * boat in two places, and both rows were storable and bookable.
 *
 * The pure half lives here so it is unit-testable without a database, and so
 * the message rendering goes through `make test-matrix` — it formats instants,
 * and this repo's claim is that date rendering is identical under any host
 * timezone and locale. The query half is in
 * `@/db/data/dto/schedule/overlap`.
 */
import {
  dayKeyOfDateColumn,
  formatDayKey,
  formatIstRange,
} from "@/lib/datetime";

/**
 * The longest window a Schedule row can occupy, in minutes.
 *
 * NOT a policy limit. `MAX_CRUISE_MINUTES` was one, and removing it is what
 * fixed the opaque 500 on a legitimate overnight sailing. This is a *derived*
 * bound, and it is the only reason the overlap scan can use an index instead of
 * reading the table.
 *
 * Given `deriveScheduleInstants`:
 *
 *   startMin = overrideStart ?? Package.startMinutesIst          -> [0, 1439]
 *   rawEnd   = overrideEnd ?? (startMin + Package.duration)
 *   endMin   = rawEnd > startMin ? rawEnd : rawEnd + 1440
 *
 * and the constraints `Package_startMinutesIst_range` (0..1439),
 * `Package_duration_range` (0 < d <= 1440) and `istMinutesSchema` (0..1439),
 * the three cases give spans of at most `duration` (<= 1440), `rawEnd - startMin`
 * (<= 1439), and `1440 - (startMin - rawEnd)` (<= 1440). So 1440 is tight — hit
 * by a 1440-minute package, and by an override whose end equals its start.
 *
 * If any of those three constraints is relaxed, THIS NUMBER MUST CHANGE or
 * `findOverlappingSchedule` starts missing conflicts.
 */
export const MAX_SAILING_MINUTES = 1440;

export const MAX_SAILING_MS = MAX_SAILING_MINUTES * 60_000;

/**
 * The earliest `startsAt` that can still overlap a window beginning at
 * `startsAt`. Anything that departed before this has provably already returned.
 */
export function overlapScanFloor(startsAt: Date): Date {
  return new Date(startsAt.getTime() - MAX_SAILING_MS);
}

/**
 * Half-open `[start, end)` intersection.
 *
 * Touching endpoints do NOT overlap: a 10:00–12:00 breakfast and a 12:00–14:00
 * lunch are back-to-back, which is how the schedule is actually run, not a
 * clash.
 */
export function intervalsOverlap(
  a: { startsAt: Date; endsAt: Date },
  b: { startsAt: Date; endsAt: Date },
): boolean {
  return a.startsAt < b.endsAt && a.endsAt > b.startsAt;
}

/** The shape `findOverlappingSchedule` selects — only what the message needs. */
export type ConflictingSchedule = {
  day: Date;
  scheduleStatus: string;
  startsAt: Date | null;
  endsAt: Date | null;
  Package: { title: string } | null;
};

/**
 * The sentence an admin reads in a toast.
 *
 * Plain text, deliberately not the `ScheduleConflictError` JSON envelope: that
 * channel is parsed only by the public booking pages, while ScheduleAddButton
 * and ScheduleUpdateButton toast `error.message` verbatim — JSON there would
 * show up as JSON.
 *
 * Names the day as well as the time because an overnight sailing can clash with
 * something on the following date, and "11:00 PM – 8:25 AM (+1)" alone does not
 * tell the admin which calendar cell to go and look at.
 */
export function formatScheduleConflictMessage(
  existing: ConflictingSchedule,
): string {
  const day = formatDayKey(
    dayKeyOfDateColumn(existing.day),
    "dayOrdinalMonth",
  );
  const window = formatIstRange(existing.startsAt, existing.endsAt);

  // A BLOCKED row has no package — it is a closure, and saying "clashes with
  // another package" about one would send the admin looking for a sailing that
  // does not exist.
  if (existing.scheduleStatus === "BLOCKED") {
    return (
      `The boat is closed on ${day} between ${window}. ` +
      `Pick a time outside that, or remove the closure first.`
    );
  }

  const title = existing.Package?.title ?? "another package";
  return (
    `This time clashes with ${title} on ${day} — ${window}. ` +
    `Pick a time that does not overlap, or change that schedule first.`
  );
}
