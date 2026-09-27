import {
  addDaysToKey,
  compareDayKeys,
  dayKeyOfDateColumn,
  dayKeyToDateColumn,
  istInstant,
  istMinutesSchema,
  istDayKeySchema,
  istToday,
  parseIstDayKey,
} from "@/lib/datetime";
import { INFINITE_QUERY_LIMIT } from "@/constants/config";
import { db } from "@/db";
import { getPackageByIdWithStatusAndCount } from "@/db/data/dto/package";
import { deriveScheduleInstants } from "@/lib/helpers/scheduleInstants";
import {
  getDateRangeArray,
  isDateValid,
  isProd,
  parseDateFormatYYYMMDDToNumber,
} from "@/lib/utils";
import {
  hasDistinctSailingTimes,
  ScheduleCreateSchema,
  ScheduleSchema,
  UpdatedDateScheduleSchema,
  ScheduleClosureSchema,
  ZERO_LENGTH_SAILING_ISSUE,
} from "@/lib/validators/ScheduleValidtor";
import { AdminProcedure, router } from "@/server/trpc";
import { revalidateSchedules } from "@/revalidator/site";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  ShouldPackageBeAvailableForPublicToSchedule,
  ShouldStatusBeAvaiablePublicWithPackage,
} from "@/lib/validators/Package";
import {
  ErrorLogger,
  scheduleWriteErrorMessage,
} from "@/lib/helpers/PrismaErrorHandler";
import { formatScheduleConflictMessage } from "@/lib/helpers/scheduleOverlap";
import { findOverlappingSchedule } from "@/db/data/dto/schedule/overlap";
import {
  getAvailableSchedules,
  getBlockedScheduleDays,
  getScheduleCount,
  getSchedulesByDateRange,
  getSchedulesByDateRangeWithBookingCount,
} from "@/db/data/dto/schedule/schedule";
import { scheduleDateRangeValidator } from "@/lib/validators/scheduleDownloadValidator";
import { $Enums } from "@prisma/client";
import {
  DeleteBlockedDays,
  getAvailableScheduleCountForGivenDateArray,
  getBlockedScheduleCountForGivenDateArray,
} from "@/db/data/dto/schedule/block";

/**
 * Admin procedure that refreshes the public pages after a successful write.
 *
 * Schedule changes decide what the booking calendar and package pages show, and
 * this app has no time-based ISR anywhere — so before this, blocking a date in
 * the dashboard never reached visitors. Applied as middleware rather than
 * appended to each mutation body so the next mutation added cannot forget it.
 */
/**
 * A whole IST day in minutes. IST observes no DST, so a day is always exactly
 * this long — which is what lets a whole-day closure be an ordinary closure
 * window rather than a special case.
 */
const MINUTES_IN_DAY = 1440;

const ScheduleMutation = AdminProcedure.use(async (opts) => {
  const result = await opts.next();
  if (result.ok) {
    await revalidateSchedules();
  }
  return result;
});

/**
 * The widest span the bulk block/unblock procedures will act on.
 *
 * Matches the cap inside `dayKeyRange`, which is what `getDateRangeArray` walks.
 * Checked here as well so an over-long range comes back as a BAD_REQUEST the
 * admin can read: `dayKeyRange` throws a bare `RangeError`, and both call sites
 * sit outside their procedure's try/catch, so without this it would surface as
 * an opaque 500.
 */
const MAX_BLOCK_RANGE_DAYS = 366;

function assertBlockRangeWithinLimit(fromDate: string, toDate: string) {
  const from = parseIstDayKey(fromDate);
  const to = parseIstDayKey(toDate);
  // Already covered by the isDateValid prologue above every call site; this is
  // just what narrows the type.
  if (!from || !to) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Date Format is not valid YYYY-MM-DD",
    });
  }
  const limit = addDaysToKey(from, MAX_BLOCK_RANGE_DAYS - 1);
  if (compareDayKeys(to, limit) > 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Date range cannot exceed ${MAX_BLOCK_RANGE_DAYS} days`,
    });
  }
}

export const schedule = router({
  getSchedulesByDateRange: AdminProcedure.input(
    scheduleDateRangeValidator,
  ).query(async ({ input: { fromDate, toDate, type } }) => {
    // parseIstDayKey + dayKeyToDateColumn, replacing the
    // parseDateFormatYYYMMDDToNumber + isDateValid prologue that used to stand
    // here and then handed its result to `new Date(str)`.
    //
    // That was correct, but only by accident, and the accident is one character
    // wide: the ES spec parses a DATE-ONLY ISO string as UTC, so
    // `new Date("2026-09-22")` is UTC midnight — which is exactly what a
    // @db.Date column wants — while `new Date("2026-09-22T00:00:00")` is LOCAL
    // midnight, which under TZ=Pacific/Kiritimati is 2026-09-21T10:00Z, a
    // different day. No validator above can tell the two apart, because both
    // are valid dates. See the same note at the ScheduleDate site below.
    const fromKey = parseIstDayKey(fromDate);
    const toKey = parseIstDayKey(toDate);
    if (!fromKey || !toKey) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Date Format is not valid YYYY-MM-DD",
      });
    }
    const FromDate = dayKeyToDateColumn(fromKey);
    const ToDate = dayKeyToDateColumn(toKey);

    try {
      if (type === "scheduleWithoutBookingCount") {
        const data = await getSchedulesByDateRange(FromDate, ToDate);
        if (!data) return null;
        return data;
      }
      const data = await getSchedulesByDateRangeWithBookingCount(
        FromDate,
        ToDate,
      );
      if (!data) return null;
      return data;
    } catch (error) {
      console.log(error);
      ErrorLogger(error);
      return null;
    }
  }),
  getSchedulesByDateOrNow: AdminProcedure.input(ScheduleSchema).query(
    async ({ input: { ScheduleDate } }) => {
      // string that will receive is in the format YYYY-MM-DD
      //________________Validate Input Starts _____________
      const date = parseDateFormatYYYMMDDToNumber(ScheduleDate);
      if (!date) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Date Format is not valid YYYY-MM-DD",
        });
      }

      const validatedDate = isDateValid(date);

      if (!validatedDate) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Requested date is invalid",
        });
      }
      //________________Validate Input ends _____________
      try {
        const schedule = await db.schedule.findMany({
          where: {
            day: new Date(ScheduleDate),
          },
        });

        if (schedule.length < 0) {
          return null;
        }
        return schedule;
      } catch (error) {
        console.log(error);
        return null;
      }
    },
  ),
  getSchedulesInfinity: AdminProcedure.input(
    z.object({
      limit: z.number().min(1).max(100).nullish(),
      cursor: z.string().nullish(),
    }),
  ).query(async ({ ctx, input }) => {
    try {
      const { cursor } = input;
      const limit = input.limit ?? INFINITE_QUERY_LIMIT;

      const data = await db.schedule.findMany({
        select: {
          day: true,
          startsAt: true,
          endsAt: true,
          id: true,
          packageId: true,
          scheduleStatus: true,
          Package: {
            select: {
              title: true,
              startMinutesIst: true,
            },
          },
        },
        where: {
          // "Upcoming" against the IST day, not the server's instant. Comparing
          // a @db.Date column to `new Date(Date.now())` meant that between
          // 18:30 and 24:00 UTC the query had already rolled past today in
          // India and hid the current day's sailings for 5.5 hours a night.
          day: {
            gte: dayKeyToDateColumn(istToday()),
          },
        },
        cursor: cursor ? { id: cursor } : undefined,
        take: limit + 1,
        // Was `[{day}, {fromTime}]`, which sorted the time LEXICOGRAPHICALLY
        // over "09:00:AM" / "4:30:PM" strings — so 4:30 PM came before 9:00 AM.
        // `startsAt` is an instant, so this is a real chronological ordering,
        // and it is index-backed by @@index([scheduleStatus, startsAt]).
        orderBy: [
          {
            day: "asc",
          },
          {
            startsAt: "asc",
          },
        ],
      });
      let nextCursor: typeof cursor | undefined = undefined;
      if (data.length > limit) {
        const nextItem = data.pop();
        nextCursor = nextItem?.id;
      }
      // The in-memory re-sort that used to live here is gone. It re-parsed the
      // legacy time strings to fix the lexicographic ordering above, but ran
      // AFTER cursor pagination — so it only ever reordered within a page,
      // leaving the overall sequence wrong across page boundaries. Ordering
      // correctly in the query fixes it at the source.
      return {
        schedules: data,
        nextCursor,
      };
    } catch (error) {
      console.log(error);
      throw new TRPCError({ code: "BAD_REQUEST", message: "Failed" });
    }
  }),
  // getupComingScheduleDates: AdminProcedure.input().query()
  createNewSchedule: ScheduleMutation.input(
    ScheduleCreateSchema.required({
      packageId: true,
    }).refine(hasDistinctSailingTimes, ZERO_LENGTH_SAILING_ISSUE),
  ).mutation(
    async ({
      ctx,
      input: {
        packageId,
        ScheduleDate,
        overrideStartMinutes,
        overrideEndMinutes,
      },
    }) => {
      /**
       * Check to do before creating a schedule.
       *  - There shouldn't be multiple schedule placed at the same Schedule time [multiple breakfast cruise].
       *  - Schedule should be new.
       *  - Schedule's can be Block be too, PackageId should be null and status should send a Blocked one.
       *  -
       */
      try {
        // `ScheduleDate` is an IstDayKey: istDayKeySchema already rejected
        // anything that is not a real YYYY-MM-DD, which is what the
        // parseDateFormatYYYMMDDToNumber + isDateValid prologue used to do by
        // hand. `dayKeyToDateColumn` is what a @db.Date wants — UTC midnight —
        // rather than `new Date(str)`, which only happens to agree.
        const day = dayKeyToDateColumn(ScheduleDate);

        const isPackageFound =
          await getPackageByIdWithStatusAndCount(packageId);

        if (!isPackageFound) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Selected Package is not found on our database.",
          });
        }

        // One numeric check, where there used to be two that tested different
        // variables: the CUSTOM gate read booleans from moment's strict
        // `hh:mm:A`, the category gate read the raw strings. Since that strict
        // parse rejected the unpadded "4:30:PM" the other parser accepted, an
        // afternoon time passed one gate and failed the other.
        // One term, where there were three: the slot was derived from the
        // category, so `isPackageStatusCustom(ScheduleTime)` only ever repeated
        // the category test beside it.
        const needsExplicitTime =
          !ShouldPackageBeAvailableForPublicToSchedule(isPackageFound);

        if (
          needsExplicitTime &&
          (overrideStartMinutes == null || overrideEndMinutes == null)
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "A departure and return time are required for private sailings.",
          });
        }

        /**
         * The "(day, slot) already taken" pre-check lived here. It was the
         * application half of `@@unique([day, schedulePackage])`, and it is
         * exactly the rule this migration removes: a date may now carry an
         * evening cruise at 15:30 and another at 17:30.
         *
         * `findOverlappingSchedule` below is the replacement, and it is
         * strictly stronger — it catches two sailings that merely intersect,
         * which a slot comparison never could.
         */
        let scheduleStatus =
          ShouldStatusBeAvaiablePublicWithPackage(isPackageFound);

        // Resolve the sailing to absolute instants once, here, rather than
        // recombining (day + time string) at every read. Same helper the
        // webhook and the migration backfill use, so a schedule created from
        // the dashboard is indistinguishable from one created at payment time.
        const instants = deriveScheduleInstants({
          day: ScheduleDate,
          packageStartMinutesIst: isPackageFound.startMinutesIst,
          packageDurationMinutes: isPackageFound.duration,
          overrideStartMinutes,
          overrideEndMinutes,
        });

        // Time-interval collision. The `findFirst` above only rules out a second
        // row in the SAME (day, slot) — it cannot see that a BREAKFAST
        // 10:00–12:00 and a LUNCH 11:00–13:00 put the same boat in two places.
        // `Schedule_no_overlapping_sailings` now enforces this in the database
        // too, so this check is no longer what makes the invariant true — it is
        // what makes the failure READABLE. The constraint alone surfaces as a
        // raw 23P01 with no mention of which package holds the boat.
        if (instants.startsAt && instants.endsAt) {
          const clash = await findOverlappingSchedule({
            startsAt: instants.startsAt,
            endsAt: instants.endsAt,
          });
          if (clash) {
            throw new TRPCError({
              code: "CONFLICT",
              message: formatScheduleConflictMessage(clash),
            });
          }
        }

        const createdSchedule = await db.schedule.create({
          data: {
            day,
            packageId,
            startsAt: instants.startsAt,
            endsAt: instants.endsAt,
            isTimeOverridden: instants.isTimeOverridden,
            scheduleStatus: scheduleStatus,
          },
        });

        return createdSchedule;
      } catch (error) {
        // Rethrown as-is rather than re-wrapped: the old re-wrap built a fresh
        // TRPCError from the code and message, discarding the cause and stack.
        if (error instanceof TRPCError) throw error;

        // Log FIRST. This catch used to discard the underlying error entirely —
        // which is how a CHECK-constraint rejection reached the dashboard as
        // "Something went wrong … report to developer" with nothing in the
        // server log for the developer to read.
        console.error("[admin.schedule.createNewSchedule] failed", {
          packageId,
          ScheduleDate,
          overrideStartMinutes,
          overrideEndMinutes,
        });
        console.error(error);
        ErrorLogger(error);

        const readable = scheduleWriteErrorMessage(error);
        throw new TRPCError({
          code: readable ? "BAD_REQUEST" : "INTERNAL_SERVER_ERROR",
          message:
            readable ??
            "Something went wrong, Please try again. and report to developer.",
        });
      }
    },
  ),
  /**
   * Edit one sailing.
   *
   * Keyed by `scheduleId` since 2026-08-decouple-slots. It took a `date` and
   * found "the schedule on that day" — which was only ever a single row because
   * `@@unique([day, schedulePackage])` capped a date at one sailing per slot and
   * the slot came along in the same input. With two evening departures on one
   * date, a date names a set, and `findFirst` would silently edit whichever the
   * database returned first.
   *
   * The date is not an input at all now: an edit changes a sailing's package or
   * its times, never the day it belongs to. Moving a sailing to another date is
   * a delete and a create, which is also the only way the overlap constraint
   * gets a say on the destination.
   */
  updateSchedule: ScheduleMutation.input(
    UpdatedDateScheduleSchema.extend({
      scheduleId: z.string().min(1),
    }).refine(hasDistinctSailingTimes, ZERO_LENGTH_SAILING_ISSUE),
  ).mutation(
    async ({
      ctx,
      input: {
        scheduleId,
        packageId,
        overrideStartMinutes,
        overrideEndMinutes,
      },
    }) => {
      try {
        const isPackageFound =
          await getPackageByIdWithStatusAndCount(packageId);

        if (!isPackageFound) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Selected Package is not found on our database.",
          });
        }

        // Same single numeric gate as createNewSchedule — see the note there.
        const needsExplicitTime =
          !ShouldPackageBeAvailableForPublicToSchedule(isPackageFound);

        if (
          needsExplicitTime &&
          (overrideStartMinutes == null || overrideEndMinutes == null)
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "A departure and return time are required for private sailings.",
          });
        }
        const Schedule = await db.schedule.findUnique({
          where: { id: scheduleId },
        });

        if (!Schedule?.id) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Sorry, Schedule not found.",
          });
        }
        let scheduleStatus =
          ShouldStatusBeAvaiablePublicWithPackage(isPackageFound);

        // Re-derive from the row's own day, not the input: an update may change
        // the package or the override times, and the instants must follow both.
        const instants = deriveScheduleInstants({
          day: Schedule.day,
          packageStartMinutesIst: isPackageFound.startMinutesIst,
          packageDurationMinutes: isPackageFound.duration,
          overrideStartMinutes,
          overrideEndMinutes,
        });

        // Re-checked even when the admin did not touch the times: an update can
        // change the PACKAGE, and an inherited departure follows the package.
        if (instants.startsAt && instants.endsAt) {
          const clash = await findOverlappingSchedule({
            startsAt: instants.startsAt,
            endsAt: instants.endsAt,
            // Without this the row conflicts with its own current window and
            // every update fails.
            excludeScheduleId: Schedule.id,
          });
          if (clash) {
            throw new TRPCError({
              code: "CONFLICT",
              message: formatScheduleConflictMessage(clash),
            });
          }
        }

        const data = await db.schedule.update({
          where: {
            id: Schedule.id,
          },
          data: {
            packageId: isPackageFound.id,
            startsAt: instants.startsAt,
            endsAt: instants.endsAt,
            isTimeOverridden: instants.isTimeOverridden,
            scheduleStatus,
          },
        });

        return data;
      } catch (error) {
        // The guard comes BEFORE the logging now. It used to sit after a bare
        // `console.log(error)`, so every deliberate BAD_REQUEST — "Time is
        // Required", "Schedule not found" — was logged as if it were a crash.
        if (error instanceof TRPCError) throw error;

        console.error("[admin.schedule.updateSchedule] failed", {
          packageId,
          scheduleId,
          overrideStartMinutes,
          overrideEndMinutes,
        });
        console.error(error);
        ErrorLogger(error);

        const readable = scheduleWriteErrorMessage(error);
        throw new TRPCError({
          code: readable ? "BAD_REQUEST" : "INTERNAL_SERVER_ERROR",
          message: readable ?? "Something went wrong!",
        });
      }
    },
  ),
  getBlockedSchedulesByDateRangeQuery: AdminProcedure.input(
    z.object({
      fromDate: z.string(),
      toDate: z.string(),
    }),
  ).query(async ({ input: { fromDate, toDate } }) => {
    // See the note on getSchedulesByDateRange: a day key goes through
    // parseIstDayKey + dayKeyToDateColumn, never `new Date(str)`.
    const fromKey = parseIstDayKey(fromDate);
    const toKey = parseIstDayKey(toDate);
    if (!fromKey || !toKey) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Date Format is not valid YYYY-MM-DD",
      });
    }
    const FromDate = dayKeyToDateColumn(fromKey);
    const ToDate = dayKeyToDateColumn(toKey);

    try {
      // DATA FETCHING
      const [availableScheduleDetails, blockedSchedulesDetails] =
        await Promise.all([
          getAvailableSchedules({
            fromDate: FromDate,
            toDate: ToDate,
          }),
          await getBlockedScheduleDays({
            fromDate: FromDate,
            toDate: ToDate,
          }),
        ]);

      // DATE FORMATTING
      const blockedDayArr = blockedSchedulesDetails.map((item) =>
        dayKeyOfDateColumn(item.day),
      );

      const availableDayArr = availableScheduleDetails.map((item) =>
        dayKeyOfDateColumn(item.day),
      );

      return {
        blockedDates: blockedDayArr,
        availableDates: availableDayArr,
      };

      // DATE FILTRATION

      // const FilteredBlockedDates =
      //   filterDatesArrayToFormattedDateString(blockedDayArr);

      // const FilteredAvailableDates =
      //   filterDatesArrayToFormattedDateString(availableDayArr);

      // RETURNING FILTERED DATES
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something unexpected happened, Please try again.",
      });
    }
  }),
  unBlockScheduleByDateRange: ScheduleMutation.input(
    z.object({
      fromDate: z.string(),
      toDate: z.string(),
    }),
  ).mutation(async ({ input: { fromDate, toDate } }) => {
    // See the note on getSchedulesByDateRange: a day key goes through
    // parseIstDayKey + dayKeyToDateColumn, never `new Date(str)`.
    const fromKey = parseIstDayKey(fromDate);
    const toKey = parseIstDayKey(toDate);
    if (!fromKey || !toKey) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Date Format is not valid YYYY-MM-DD",
      });
    }
    assertBlockRangeWithinLimit(fromDate, toDate);

    const FromDate = dayKeyToDateColumn(fromKey);
    const ToDate = dayKeyToDateColumn(toKey);

    const dates = getDateRangeArray({ fromDate: FromDate, toDate: ToDate });

    // CHECK 1 - Making sure if all dates, does not contain existing schedule

    const availableCount =
      await getAvailableScheduleCountForGivenDateArray(dates);

    // If any date found with available schedule, return early

    if (availableCount) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Requested dates contains ongoing schedule package",
      });
    }

    // CHECK 2 - MAking sure if all packages of each date are currently blocked

    /**
     * One closure per date, not five.
     *
     * Blocking a day used to mean writing a BLOCKED row for each of the five
     * slots, so a fully-blocked date had exactly five rows and this count was
     * `dates.length * 5`. A closure is now a single row spanning the whole IST
     * day, which says the same thing without pretending the day has five parts.
     */
    const expectedBlockedCount = dates.length;

    const actualBlockedCount =
      await getBlockedScheduleCountForGivenDateArray(dates);

    // If fetched blocked dates and calculated blocked dates does not match return early

    if (expectedBlockedCount !== actualBlockedCount) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Requested date does not contain completely blocked schedules",
      });
    }

    // actual mutation query for unblocking

    try {
      const removed = DeleteBlockedDays(dates);
      return removed;
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something unexpected happened, Please try again.",
      });
    }
  }),
  blockScheduleByDateRange: ScheduleMutation.input(
    z.object({
      fromDate: z.string(),
      toDate: z.string(),
    }),
  ).mutation(async ({ input: { fromDate, toDate } }) => {
    // See the note on getSchedulesByDateRange: a day key goes through
    // parseIstDayKey + dayKeyToDateColumn, never `new Date(str)`.
    const fromKey = parseIstDayKey(fromDate);
    const toKey = parseIstDayKey(toDate);
    if (!fromKey || !toKey) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Date Format is not valid YYYY-MM-DD",
      });
    }
    assertBlockRangeWithinLimit(fromDate, toDate);

    // console.log("BEFORE new Date parse: ", { from: fromDate, to: toDate });

    const FromDate = dayKeyToDateColumn(fromKey);
    const ToDate = dayKeyToDateColumn(toKey);

    // console.log("AFTER new Date parse: ", { from: FromDate, to: ToDate });

    // check if any schedules are active in the received date range - if yes return, else continue
    const scheduleCount = await getScheduleCount({ FromDate, ToDate });

    if (scheduleCount > 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Schedule cannot be blocked because the date range you've selected overlaps with an existing schedule",
      });
    }

    // creating date array using received dates
    const dates = getDateRangeArray({ fromDate: FromDate, toDate: ToDate });

    // console.log("FINAL from and to date from server: ", {
    //   "from": dates[0],
    //   "to": dates[dates.length - 1],
    // });

    /**
     * One whole-day closure per date.
     *
     * This built five rows per date, one per slot. A closure now carries real
     * instants and spans IST midnight to the next IST midnight — 1440 minutes,
     * which is exactly `MAX_SAILING_MINUTES`, so the overlap scan covers it
     * unchanged and the EXCLUDE constraint makes it genuinely block everything
     * that day rather than merely marking five slot names.
     */
    const blockScheduleData = dates.flatMap((date) => {
      const dayKey = dayKeyOfDateColumn(date);
      const startsAt = istInstant(dayKey, 0);
      const endsAt = istInstant(dayKey, MINUTES_IN_DAY);
      if (!startsAt || !endsAt) return [];
      return [
        {
          day: dayKeyToDateColumn(dayKey),
          startsAt,
          endsAt,
          scheduleStatus: "BLOCKED" as const,
        },
      ];
    });

    // block schedule for the given date range
    try {
      const result = await db.$transaction((tx) =>
        tx.schedule.createMany({
          data: blockScheduleData,
          skipDuplicates: true,
        }),
      );
      return result;
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something unexpected happened, Please try again.",
      });
    }
  }),
  /**
   * Close the boat for a window on a date, or for the whole date.
   *
   * Was `blockScheduleByDateAndStatus`, which took a slot and wrote a BLOCKED
   * row with NO instants — a marker meaning "the LUNCH slot is shut". That
   * could not stop anything at the database level, because a row with null
   * instants sits outside the overlap constraint entirely; it only stopped the
   * app from creating the one schedule that slot could have held.
   *
   * A closure now carries a real window and is policed by the same EXCLUDE
   * constraint as a sailing, so nothing can be created or booked inside it.
   * Omit both minutes to close the entire IST day.
   */
  blockScheduleByDateAndStatus: ScheduleMutation.input(
    ScheduleClosureSchema.refine(
      hasDistinctSailingTimes,
      ZERO_LENGTH_SAILING_ISSUE,
    ),
  ).mutation(
    async ({ input: { ScheduleDate, overrideStartMinutes, overrideEndMinutes } }) => {
      const wholeDay =
        overrideStartMinutes == null && overrideEndMinutes == null;

      const startsAt = istInstant(
        ScheduleDate,
        wholeDay ? 0 : (overrideStartMinutes ?? 0),
      );
      const endsAt = istInstant(
        ScheduleDate,
        wholeDay ? MINUTES_IN_DAY : (overrideEndMinutes ?? MINUTES_IN_DAY),
      );

      if (!startsAt || !endsAt) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Could not read that closure time, please try again.",
        });
      }

      // Named here rather than left to the raw 23P01, which says only that
      // something overlapped.
      const clash = await findOverlappingSchedule({ startsAt, endsAt });
      if (clash) {
        throw new TRPCError({
          code: "CONFLICT",
          message: formatScheduleConflictMessage(clash),
        });
      }

      try {
        const blockedSchedule = await db.schedule.create({
          data: {
            day: dayKeyToDateColumn(ScheduleDate),
            startsAt,
            endsAt,
            // A closure belongs to the boat, not a package —
            // `Schedule_closure_has_no_package` enforces it.
            packageId: null,
            scheduleStatus: "BLOCKED",
          },
        });
        revalidateSchedules();
        return blockedSchedule;
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: scheduleWriteErrorMessage(error) ?? undefined,
        });
      }
    },
  ),
  unBlockScheduleById: ScheduleMutation.input(
    z.object({
      scheduleId: z.string(),
    }),
  ).mutation(async ({ ctx, input: { scheduleId } }) => {
    try {
      const data = await db.schedule.findUnique({
        where: {
          id: scheduleId,
          scheduleStatus: "BLOCKED",
        },
      });
      if (!data) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Schedule not found.",
        });
      }
      const deletedData = await db.schedule.delete({
        where: {
          id: scheduleId,
          scheduleStatus: "BLOCKED",
        },
      });
      return deletedData;
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong on server",
      });
    }
  }),
  deleteScheduleById: ScheduleMutation.input(
    z.object({
      scheduleId: z.string(),
    }),
  ).mutation(async ({ ctx, input: { scheduleId } }) => {
    try {
      const isScheduleExists = await db.schedule.count({
        where: {
          id: scheduleId,
        },
      });
      if (!isScheduleExists) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "schedule not found.",
        });
      }
      const isScheduleBookingFound = await db.booking.findFirst({
        where: {
          scheduleId,
        },
        select: {
          id: true,
        },
      });
      if (isScheduleBookingFound?.id) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Schedule Cannot be deleted because of existing booking found.",
        });
      }
      const data = await db.schedule.delete({
        where: {
          id: scheduleId,
        },
      });
      return data;
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong",
      });
    }
  }),
  clearSchedule: ScheduleMutation.mutation(async () => {
    try {
      if (isProd) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "You are on production cannot cascade all the schedules.",
        });
      }

      await db.booking.deleteMany();
      await db.schedule.deleteMany();
      // const clearSchedule = await db.schedule.deleteMany({});
      return true;
    } catch (error) {
      console.log(error);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "SOmehting went wrong",
      });
    }
  }),
});
