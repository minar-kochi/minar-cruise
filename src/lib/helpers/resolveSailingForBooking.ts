import "server-only";
import { db } from "@/db";
import {
  findPackageByIdExcludingCustomAndExclusive,
  TFindPackageByIdExcludingCustomAndExclusive,
} from "@/db/data/dto/package";
import { deriveScheduleInstants } from "@/lib/helpers/scheduleInstants";
import { partySize, seatConsumingBookingWhere } from "@/lib/helpers/seatConsumption";
import { getBookingConfig } from "@/lib/helpers/config/getBookingConfig";
import { resolvePackageBookingRule } from "@/lib/config/bookingConfig.types";
import { dayKeyToDateColumn, parseIstDayKey } from "@/lib/datetime";
import {
  ScheduleConflictError,
  TSailingAlternative,
} from "@/Types/Schedule/ScheduleConflictError";
import { Schedule } from "@prisma/client";
import { TRPCError } from "@trpc/server";

/**
 * Decide which sailing a booking attaches to, for a (package, date) and an
 * optional explicit departure.
 *
 * Replaces `resolveSailingForBooking`, whose whole shape assumed a
 * (package, date) named at most one schedule:
 *
 *     findFirst({ where: { day, OR: [{ schedulePackage: slot }, { packageId }] },
 *                 orderBy: [{ createdAt: "asc" }, { id: "asc" }] })
 *
 * That `orderBy` was load-bearing and is the reason this had to be rewritten
 * rather than adapted. It existed because `packageId` was never unique within a
 * day, so `findFirst` already had more than one candidate and an unordered pick
 * would vary between identical requests. Ordering made the choice STABLE — it
 * could not make it CORRECT. Once a package may hold an evening cruise at 15:30
 * and another at 17:30, "oldest row wins" silently books the customer onto
 * whichever one the admin happened to create first.
 *
 * The rule now:
 *
 *   1. An explicit `scheduleId` is VALIDATED AND TRUSTED. This is the only
 *      thing that can express "the 15:30 one, not the 17:30 one".
 *   2. Otherwise the package's own default window is used — the customer asked
 *      for this package on this date and that is what the package means.
 *   3. If that window is unavailable we do NOT silently substitute another.
 *      The customer is asked, via SCHEDULE_PICK_REQUIRED and `alternatives`.
 *
 * Invariant, unchanged and still enforced here rather than trusted from the
 * client: whatever comes back is on `selectedScheduleDate`.
 */

const scheduleSelect = {
  id: true,
  packageId: true,
  day: true,
  scheduleStatus: true,
  createdAt: true,
  updatedAt: true,
  // The resolved schedule is the authority on when this sailing departs —
  // booking-link generation snapshots these rather than re-deriving from the
  // package, so an override set by an admin is respected.
  startsAt: true,
  endsAt: true,
  isTimeOverridden: true,
  Package: {
    select: {
      title: true,
      slug: true,
    },
  },
} as const;

export type TResolvedSchedule = Schedule & {
  Package: { title: string; slug: string } | null;
};

export type TResolveSailingResult =
  | {
      decider: "schedule.create";
      packageIdExists: TFindPackageByIdExcludingCustomAndExclusive;
      /** Where the new sailing will go. Already checked against closures. */
      instants: { startsAt: Date; endsAt: Date };
      schedule: null;
    }
  | {
      decider: "schedule.existing";
      packageIdExists: TFindPackageByIdExcludingCustomAndExclusive;
      instants: { startsAt: Date; endsAt: Date };
      schedule: TResolvedSchedule;
    };

function resolveDayColumn(value: string | Date): Date {
  if (value instanceof Date) return value;
  const key = parseIstDayKey(value);
  if (!key) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Invalid date: ${value}`,
    });
  }
  return dayKeyToDateColumn(key);
}

function conflict(
  message: string,
  extra: Partial<ScheduleConflictError> = {},
): TRPCError {
  const payload: ScheduleConflictError = {
    title: null,
    slug: null,
    subCode: "SCHEDULE_PICK_REQUIRED",
    message,
    ...extra,
  };
  return new TRPCError({ code: "CONFLICT", message: JSON.stringify(payload) });
}

/**
 * The package's other bookable departures that day, in running order.
 *
 * Deliberately excludes the window that just failed: offering the customer the
 * thing that was refused reads as a broken form. Seat counts use the shared
 * consuming-status rule so a departure that is full does not appear pickable.
 */
async function bookableAlternatives(args: {
  packageId: string;
  dayColumn: Date;
  excludeScheduleId?: string | null;
  maxBoatSeat: number;
  now: Date;
}): Promise<TSailingAlternative[]> {
  const rows = await db.schedule.findMany({
    where: {
      day: args.dayColumn,
      packageId: args.packageId,
      scheduleStatus: "AVAILABLE",
      startsAt: { not: null },
      ...(args.excludeScheduleId ? { id: { not: args.excludeScheduleId } } : {}),
    },
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      Booking: {
        where: seatConsumingBookingWhere(args.now),
        select: { numOfAdults: true, numOfChildren: true, numOfBaby: true },
      },
    },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });

  return rows
    .filter((r) => r.startsAt !== null && r.endsAt !== null)
    // A departure that has already left is not an alternative.
    .filter((r) => r.startsAt! > args.now)
    .map((r) => ({
      scheduleId: r.id,
      startsAt: r.startsAt!,
      endsAt: r.endsAt!,
      seatsLeft: Math.max(
        0,
        args.maxBoatSeat - r.Booking.reduce((t, b) => t + partySize(b), 0),
      ),
    }))
    .filter((a) => a.seatsLeft > 0);
}

export async function resolveSailingForBooking({
  packageId,
  scheduleId,
  selectedScheduleDate,
  allowHidden = false,
}: {
  packageId: string;
  /**
   * The departure the customer actually chose.
   *
   * This is now AUTHORITATIVE, not the advisory hint it used to be. The old
   * comment here read "never affects which schedule is returned" — that was the
   * right call when a stale id could silently move a booking to another DAY,
   * because the date alone identified the schedule. It stopped being right when
   * a date started carrying several departures: refusing to look at the id
   * leaves no way to say which one was picked. The date check below is what
   * kept the old behaviour safe, and it is retained in full.
   */
  scheduleId?: string | null;
  selectedScheduleDate: string | Date;
  /**
   * Set only by the booking-link flows. A link issued before the package was
   * hidden has to keep resolving; the public booking form must not.
   */
  allowHidden?: boolean;
}): Promise<TResolveSailingResult> {
  const now = new Date();

  const packageIdExists = await findPackageByIdExcludingCustomAndExclusive(
    packageId,
    { allowHidden },
  );

  if (!packageIdExists) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Could not find given package",
    });
  }

  // Validated rather than `new Date(...)`, which is what the old resolver used.
  // A day key is the wire format everywhere else in this codebase; parsing it
  // through the same gate keeps a malformed one out of a `day` equality filter,
  // where it would silently match nothing instead of erroring.
  const dayColumn = resolveDayColumn(selectedScheduleDate);

  const cfg = await getBookingConfig();
  const { maxBoatSeat } = resolvePackageBookingRule(packageIdExists, cfg);

  // ------------------------------------------------ 1. explicit departure
  if (scheduleId) {
    const picked = await db.schedule.findUnique({
      select: scheduleSelect,
      where: { id: scheduleId },
    });

    // Deleted between rendering the form and submitting it — schedules are
    // legitimately removed by admins while a form sits open, so this is a
    // normal outcome, not an attack. Fall through to the default-window path.
    if (picked) {
      // THE DATE CHECK, preserved verbatim in intent from the old resolver: a
      // client that sends an id belonging to another day must never be
      // ticketed for that day. The calendar could produce such an id by
      // changing the date without clearing the selection.
      if (picked.day.getTime() !== dayColumn.getTime()) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "That departure is not on the date you selected. Please pick the time again.",
        });
      }

      if (picked.packageId !== packageIdExists.id) {
        const payload: ScheduleConflictError = {
          title: picked.Package?.title ?? "",
          slug: picked.Package?.slug ?? "",
          subCode: "SCHEDULE_CONFLICT_WITH_PACKAGE",
          message: `There is Another Schedule at this Date and Time, Please Check ${picked.Package?.title} to book for this date`,
        };
        throw new TRPCError({
          code: "CONFLICT",
          message: JSON.stringify(payload),
        });
      }

      if (picked.scheduleStatus !== "AVAILABLE") {
        throw conflict(
          "That departure is no longer available. Please choose another time.",
          {
            alternatives: await bookableAlternatives({
              packageId: packageIdExists.id,
              dayColumn,
              excludeScheduleId: picked.id,
              maxBoatSeat,
              now,
            }),
          },
        );
      }

      if (!picked.startsAt || !picked.endsAt) {
        // Unreachable while Schedule_instants_present holds; kept so a
        // constraint regression surfaces as a message rather than a crash.
        throw new TRPCError({
          code: "UNPROCESSABLE_CONTENT",
          message: "That departure has no sailing time set.",
        });
      }

      return {
        decider: "schedule.existing",
        packageIdExists,
        instants: { startsAt: picked.startsAt, endsAt: picked.endsAt },
        schedule: picked as TResolvedSchedule,
      };
    }

    console.warn(
      `[resolveSailing] scheduleId ${scheduleId} not found for ${String(selectedScheduleDate)}; falling back to the package default window`,
    );
  }

  // ------------------------------------------- 2. the package's own window
  const derived = deriveScheduleInstants({
    day: dayColumn,
    packageStartMinutesIst: packageIdExists.startMinutesIst,
    packageDurationMinutes: packageIdExists.duration,
  });

  if (!derived.startsAt || !derived.endsAt) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "This package has no departure time configured.",
    });
  }

  const { startsAt, endsAt } = derived;

  // Anything already occupying that water: this package's own sailing (attach
  // to it), another package's (a real conflict), or a closure (the day is shut
  // for that window). One query answers all three.
  const occupying = await db.schedule.findFirst({
    select: scheduleSelect,
    where: {
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
    },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });

  const alternatives = () =>
    bookableAlternatives({
      packageId: packageIdExists.id,
      dayColumn,
      excludeScheduleId: occupying?.id,
      maxBoatSeat,
      now,
    });

  if (!occupying && packageIdExists.onlyScheduledSailings) {
    // An event package — New Year's Eve — exists only on the sailings an admin
    // created. Opening one here, however large the party, would put a New
    // Year cruise on a September evening. The alternatives are this package's
    // own sailings that day, if any; usually there are none and the calendar
    // should not have offered the date at all.
    throw conflict(
      "This package sails only on its scheduled dates. Please choose one of its departures.",
      { alternatives: await alternatives() },
    );
  }

  if (!occupying) {
    return {
      decider: "schedule.create",
      packageIdExists,
      instants: { startsAt, endsAt },
      schedule: null,
    };
  }

  if (occupying.scheduleStatus === "BLOCKED") {
    throw conflict(
      "That departure time is closed on this date. Please choose another time.",
      { alternatives: await alternatives() },
    );
  }

  if (occupying.packageId !== packageIdExists.id) {
    /**
     * DELIBERATELY does not name the occupying package.
     *
     * Two conflict messages existed before this migration, with opposite
     * policies, because slots kept the two cases apart:
     *
     *   - the (day, slot) resolver found the customer's OWN slot held by
     *     another package, and answered with SCHEDULE_CONFLICT_WITH_PACKAGE,
     *     naming it — the public pages parse that subCode to link the customer
     *     to the package that actually holds the date;
     *   - the create path found a plain TIME overlap and answered
     *     "not available on the date you selected", naming nothing, because
     *     which package holds the boat is an internal detail and naming it
     *     invites "well can I book that one then".
     *
     * With slots gone the resolver reaches both through one query, so the
     * distinction is drawn by how the customer got here instead: naming the
     * package is right when they PICKED a specific departure and it turned out
     * to belong to someone else (handled above, in the explicit-scheduleId
     * branch), and wrong when they merely asked for this package on this date
     * and the water happens to be taken.
     */
    throw conflict(
      "That package is not available on the date you selected. Please choose another time or date.",
      { alternatives: await alternatives() },
    );
  }

  if (occupying.scheduleStatus !== "AVAILABLE") {
    throw conflict(
      "That departure is not open for online booking on this date.",
      { alternatives: await alternatives() },
    );
  }

  if (!occupying.startsAt || !occupying.endsAt) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "That departure has no sailing time set.",
    });
  }

  return {
    decider: "schedule.existing",
    packageIdExists,
    instants: { startsAt: occupying.startsAt, endsAt: occupying.endsAt },
    schedule: occupying as TResolvedSchedule,
  };
}
