import { TScheduleDataDayReplaceString } from "@/Types/type";
import { IstDayKey, dayKeyOfDateColumn } from "@/lib/datetime";

/**
 * `organizeScheduleData` and `placeOrganizedDataIntoPackageIdAndScheduleTime`
 * lived here until 2026-08-decouple-slots.
 *
 * They bucketed a day's schedules into five named fields — breakfast, lunch,
 * sunset, dinner, custom — which was a faithful model only because
 * `@@unique([day, schedulePackage])` made five the maximum a date could hold.
 * A day now holds any number of departures, so a fixed record cannot represent
 * one and the ordered list below replaces both.
 *
 * Worth recording, because it is the failure mode the slot grid invited:
 * `placeOrganizedDataIntoPackageIdAndScheduleTime` populated its `sunset` entry
 * from `OrgData.dinner?.packageId`. Five near-identical branches differing only
 * by a name is exactly where that hides, and nothing caught it because the two
 * were usually the same package anyway.
 */

/**
 * A day's schedules in running order.
 *
 * `startsAt` is the sort key rather than `createdAt`: the list is what the admin
 * reads as "the day's timetable", and creation order says nothing about when a
 * boat leaves. Rows without instants sort last — they cannot exist since
 * `Schedule_instants_present` was tightened, but ordering stays total.
 */
export function sortSailingsByDeparture<T extends { startsAt: Date | null; id: string }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    if (!a.startsAt && !b.startsAt) return a.id < b.id ? -1 : 1;
    if (!a.startsAt) return 1;
    if (!b.startsAt) return -1;
    const d = a.startsAt.getTime() - b.startsAt.getTime();
    // Ties broken by id so identical requests render identically.
    return d !== 0 ? d : a.id < b.id ? -1 : 1;
  });
}

/**
 * Re-keys a schedule row by its IST calendar day.
 *
 * Generic over the row shape on purpose: the callers are Prisma `select`s of
 * varying width (the schedule table takes fewer columns than the booking view),
 * and this function only cares about `day`. Typing it to the full `Schedule`
 * model forced partial selects to be cast, which defeated the point.
 */
export function convertScheduleDataDateToDateString<T extends { day: Date }>(
  Schedule: T,
): Omit<T, "day"> & { day: IstDayKey } {
  const day = dayKeyOfDateColumn(Schedule.day);
  if (!day) {
    throw new Error(
      `Schedule has an unreadable day column — refusing to build a keyed schedule with a wrong date.`,
    );
  }
  // Only `day` changes representation, to its IST calendar key. createdAt,
  // updatedAt, startsAt and endsAt stay real Dates.
  //
  // This previously overwrote createdAt AND updatedAt with the *day* — so every
  // admin screen reading a schedule's createdAt was reading its sailing date
  // instead. Nothing depended on the wrong values, so restoring them is safe.
  return { ...Schedule, day };
}
