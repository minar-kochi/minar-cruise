import { db } from "@/db";
import { $Enums } from "@prisma/client";

/**
 * Create a sailing.
 *
 * Rebuilt by 2026-08-decouple-slots. The previous version took a
 * `scheduleTimeForPackage: SCHEDULED_TIME` and wrote `day`, `schedulePackage`
 * and `scheduleStatus` — and NO instants — then swallowed whatever came back
 * with `catch { return null }`. Against a contracted database that is a
 * guaranteed `Schedule_instants_present` violation for any non-BLOCKED row,
 * reported to the caller as a plain `null`.
 *
 * Instants are now required, because they are what identifies the sailing.
 */
export async function CreateSchedule({
  day,
  startsAt,
  endsAt,
  packageId,
  scheduleStatus,
  isTimeOverridden = false,
}: {
  /** The IST calendar day. Must agree with `startsAt` — see the CHECK. */
  day: Date;
  startsAt: Date;
  endsAt: Date;
  packageId: string;
  scheduleStatus: $Enums.SCHEDULE_STATUS;
  isTimeOverridden?: boolean;
}) {
  // Deliberately NOT wrapped in try/catch. The two failures worth having here
  // are the overlap exclusion (23P01) and the day/instant CHECK, and both are
  // messages a caller must surface rather than turn into a silent null.
  return await db.schedule.create({
    data: {
      packageId,
      day,
      startsAt,
      endsAt,
      scheduleStatus,
      isTimeOverridden,
    },
  });
}
