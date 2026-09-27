import { db } from "@/db";
import { overlapScanFloor } from "@/lib/helpers/scheduleOverlap";

export type TFindOverlappingScheduleDTO = Awaited<
  ReturnType<typeof findOverlappingSchedule>
>;

/**
 * The schedule whose sailing window intersects `[startsAt, endsAt)`, or null.
 *
 * There IS a database constraint behind this now —
 * `Schedule_no_overlapping_sailings`, an `EXCLUDE USING gist` added in
 * prisma/sql/2026-08-schedule-overlap/001. (It needs no btree_gist: that is
 * required only for a scalar `WITH =` alongside the range, and this excludes on
 * the range alone.)
 *
 * This function is therefore no longer the only thing standing between the
 * dashboard and two cruises on one boat — but it is still worth having, because
 * it is what produces a readable message naming the clashing package and its
 * window. The constraint alone would surface as a raw 23P01.
 *
 * It remains check-then-write, so two concurrent creates can both pass here;
 * the loser now hits the constraint instead of writing. Keep the two rules in
 * step: the half-open `[startsAt, endsAt)` comparison below is the same one the
 * constraint makes.
 *
 * Deliberately NOT wrapped in the `try/catch -> ErrorLogger -> return null`
 * shape its sibling DTOs use. Here `null` means "no conflict, go ahead and
 * write", so swallowing a query failure would turn a database hiccup into a
 * silently overlapping schedule. Let it throw; the router logs and reports it.
 */
export async function findOverlappingSchedule({
  startsAt,
  endsAt,
  excludeScheduleId,
}: {
  startsAt: Date;
  endsAt: Date;
  /** The row being edited — without this, every update conflicts with itself. */
  excludeScheduleId?: string | null;
}) {
  return await db.schedule.findFirst({
    where: {
      ...(excludeScheduleId ? { id: { not: excludeScheduleId } } : {}),

      /**
       * BLOCKED rows are INCLUDED, and that is what 2026-08-decouple-slots
       * changed here.
       *
       * This read `scheduleStatus: { not: "BLOCKED" }`, because a blocked row
       * was a slot marker with NULL instants that could not collide with
       * anything. A BLOCKED row is now a CLOSURE over a real window — the boat
       * is unavailable then — so it is exactly the thing a new sailing must not
       * be created inside.
       *
       * It has to stay in step with `Schedule_no_overlapping_sailings`, which
       * dropped the same term. When the two disagree the constraint still wins,
       * but it surfaces as a bare 23P01 naming nothing — which is the entire
       * reason this function exists.
       */

      startsAt: {
        // The intersection itself is `existing.startsAt < endsAt AND
        // existing.endsAt > startsAt`. Written alone that is a full-table filter,
        // because neither bound constrains `startsAt` from below.
        //
        // The floor is what makes it a range scan on Schedule_startsAt_idx:
        // overlap needs `existing.endsAt > startsAt`, and no sailing is longer
        // than MAX_SAILING_MS, so `existing.startsAt > startsAt - MAX_SAILING_MS`.
        // At most a 48h window of rows — with @@unique([day, schedulePackage])
        // and five slot values, that is ~15 candidates however big the table gets.
        //
        // `gte` rather than the provably-sufficient `gt`: one millisecond wider,
        // and it cannot produce a false negative if the bound is ever loosened.
        gte: overlapScanFloor(startsAt),
        lt: endsAt,
      },
      endsAt: { gt: startsAt },
    },
    select: {
      id: true,
      day: true,
      scheduleStatus: true,
      startsAt: true,
      endsAt: true,
      Package: { select: { title: true, slug: true } },
    },
    // Deterministic pick when more than one row clashes, so the message an admin
    // sees does not change between identical attempts.
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
}
