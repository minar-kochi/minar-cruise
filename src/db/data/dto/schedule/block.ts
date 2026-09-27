import { db } from "@/db";

/**
 * Reopen days that were closed in bulk.
 *
 * The `scheduleStatus: "BLOCKED"` term is load-bearing and was missing: this
 * deleted EVERY schedule on the given dates. The caller gates on
 * `getAvailableScheduleCountForGivenDateArray` being 0 first, which covers
 * AVAILABLE rows — but not EXCLUSIVE ones, and `Booking.scheduleId` is
 * ON DELETE CASCADE, so unblocking a date range that happened to contain a
 * private charter would have taken its paid bookings with it.
 *
 * Narrowing it here rather than relying on the caller: a delete this broad
 * should not depend on a check made in another file.
 */
export async function DeleteBlockedDays(dates: Date[]) {
  return await db.$transaction((tx) =>
    tx.schedule.deleteMany({
      where: {
        day: {
          in: dates,
        },
        scheduleStatus: "BLOCKED",
      },
    }),
  );
}
export async function getAvailableScheduleCountForGivenDateArray(
  dates: Date[],
) {
  return await db.schedule.count({
    where: {
      day: {
        in: dates,
      },
      scheduleStatus: "AVAILABLE",
    },
  });
}
export async function getBlockedScheduleCountForGivenDateArray(dates: Date[]) {
  return await db.schedule.count({
    where: {
      day: {
        in: dates,
      },
      scheduleStatus: "BLOCKED",
    },
  });
}