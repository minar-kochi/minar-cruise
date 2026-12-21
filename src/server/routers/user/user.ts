import {
  dayKeyOfDateColumn,
  dayKeyToDateColumn,
  endOfMonthKey,
  formatDayKey,
  getBookingWindow,
  istToday,
  isWithinBookingWindow,
  parseIstDayKey,
  startOfMonthKey,
} from "@/lib/datetime";
import ExclusiveBookingEmailToAdmin from "@/components/services/sendExclusiveBooking";
import { db } from "@/db";
import { ErrorLogger } from "@/lib/helpers/PrismaErrorHandler";
import { verifyRecaptcha } from "@/lib/helpers/recaptcha";
import { resolveSailingForBooking } from "@/lib/helpers/resolveSailingForBooking";
import { sendNodeMailerEmail } from "@/lib/helpers/resend";
import {
  isCurrentMonthSameAsRequestedMonth,
  isDateValid,
  parseDateFormatYYYMMDDToNumber,
} from "@/lib/utils";
import { exclusivePackageValidator } from "@/lib/validators/exclusivePackageContactValidator";
import { onlineBookingFormValidator } from "@/lib/validators/onlineBookingValidator";
import { publicProcedure, router } from "@/server/trpc";
import { $Enums, PrismaClient } from "@prisma/client";
import { render } from "@react-email/components";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { bookingLink } from "./bookingLink";
import { reserveBookingAndCreateOrder } from "./reserveBookingAndCreateOrder";
import { releaseCheckoutHold } from "./releaseCheckoutHold";
import { getUserBookingDetails, totalBookedSeats } from "@/db/data/dto/booking";
import { seatConsumingBookingWhere } from "@/lib/helpers/seatConsumption";
import { cuidRegex } from "@/lib/helpers/regex";
import { BookingCuidValidator } from "@/lib/validators/Booking";
import { getBookingConfig } from "@/lib/helpers/config/getBookingConfig";
import { resolvePackageBookingRule } from "@/lib/config/bookingConfig.types";
import { isPrivateSailingPackage } from "@/lib/validators/Package";

/** Whether an upcoming-sailing chip can be tapped, and if not, why. */
export type TUpcomingSailingStatus = "open" | "full" | "blocked";

type TBlockedScheduleDateArray = {
  day: Date;
}[];

type TScheduleData = {
  id: string;
  day: Date;
  packageId: string | null;
  scheduleStatus: $Enums.SCHEDULE_STATUS;
}[];

export const user = router({
  bookingLink,
  createSubscription: publicProcedure
    .input(
      z.object({
        name: z.string().min(3, {
          message: "Min 3 letter req.",
        }),
        email: z.string().email({ message: "Invalid email" }),
        token: z.string().optional(),
      }),
    )
    .mutation(async ({ input: { email, name, token } }) => {
      await verifyRecaptcha(token);

      try {
        const data = await db.user.create({
          data: {
            name,
            email,
          },
        });

        return data.id;
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Something went wrong",
        });
      }
    }),
  /**
   * The next few bookable sailings of one package, soonest first.
   *
   * The calendar fetches one month at a time and opens on the current month,
   * which is fine for a cruise that sails most days and useless for one that
   * sails once a year: a customer on 29 September would see an entirely grey
   * calendar for the New Year's Eve cruise and conclude it cannot be booked.
   * This lets the calendar open on the first sailing's month and list the
   * sailings as one-tap choices.
   *
   * These chips used to be filtered on `startsAt > now` and nothing else, so a
   * sold-out sailing, one already inside its lead-time cut-off, and one on a
   * day an admin had closed all rendered as tappable — and the customer found
   * out only at payment. Each chip now answers the same questions the calendar
   * and the booking path answer:
   *
   *   - past the cut-off → DROPPED. Same resolved rule and the same
   *     `isWithinBookingWindow` that `reserveBookingAndCreateOrder` gates on,
   *     against the sailing's own `startsAt`. There is nothing to show for a
   *     sailing that can never be sold again, and dropping it in SQL keeps
   *     `take` meaning "the next six sellable ones".
   *   - full → kept, `status: "full"`. Same seat rule as the month query
   *     (`seatConsumingBookingWhere` against `maxBoatSeat`), so a chip and the
   *     calendar cannot disagree about whether a date is sold out. Kept rather
   *     than dropped because "sold out" is information on an event cruise that
   *     sails once a year; the client renders it disabled.
   *   - blocked day → kept, `status: "blocked"`. Mirrors the month query, which
   *     greys the whole day when any BLOCKED or EXCLUSIVE row sits on it.
   *
   * `resolveSailingForBooking` remains the authority at intent time; this only
   * stops the page offering what the server would refuse.
   */
  getUpcomingSailings: publicProcedure
    .input(z.object({ packageId: z.string() }))
    .query(async ({ input: { packageId } }) => {
      const pkg = await db.package.findFirst({
        where: { id: packageId, isVisible: true },
        select: {
          minLeadTimeHours: true,
          minNewBookingCount: true,
          isBookableOnline: true,
          onlyScheduledSailings: true,
        },
      });
      if (!pkg) return [];

      const cfg = await getBookingConfig();
      const rule = resolvePackageBookingRule(pkg, cfg);

      /**
       * ONE `now` for the whole read, as in the month query: the cut-off bound
       * and every seat hold below are judged against the same instant.
       *
       * The SQL bound is `isWithinBookingWindow` rearranged — closesAt > now
       * ⟺ startsAt − lead > now ⟺ startsAt > now + lead — computed with
       * `getBookingWindow`'s own rounding so the two cannot drift by a
       * millisecond. The in-memory `isWithinBookingWindow` below is the
       * canonical check; the bound only makes `take` count sellable rows.
       */
      const now = new Date();
      // A departure at the epoch closes exactly `lead` ms before it, so the
      // negated `closesAt` is the lead in ms, rounded as the gate rounds it.
      const leadMs = -getBookingWindow({
        departsAt: new Date(0),
        minLeadTimeHours: rule.minLeadTimeHours,
      }).closesAt.getTime();
      const earliestSellable = new Date(now.getTime() + leadMs);

      const rows = await db.schedule.findMany({
        where: {
          packageId,
          scheduleStatus: "AVAILABLE",
          startsAt: { gt: earliestSellable },
        },
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
        take: 6,
        select: {
          id: true,
          day: true,
          startsAt: true,
          endsAt: true,
          Booking: {
            where: seatConsumingBookingWhere(now),
            select: { totalBooking: true },
          },
        },
      });

      const closedDays = rows.length
        ? await db.schedule.findMany({
            where: {
              day: { in: rows.map((r) => r.day) },
              scheduleStatus: { in: ["BLOCKED", "EXCLUSIVE"] },
            },
            select: { day: true },
          })
        : [];
      const closedDayKeys = new Set(
        closedDays.map((c) => dayKeyOfDateColumn(c.day)),
      );

      return rows.flatMap((r) => {
        const day = dayKeyOfDateColumn(r.day);
        if (!day || !r.startsAt || !r.endsAt) return [];
        if (
          !isWithinBookingWindow({
            departsAt: r.startsAt,
            minLeadTimeHours: rule.minLeadTimeHours,
            now,
          })
        ) {
          return [];
        }
        const booked = r.Booking.reduce((sum, b) => sum + b.totalBooking, 0);
        const status: TUpcomingSailingStatus = closedDayKeys.has(day)
          ? "blocked"
          : booked >= rule.maxBoatSeat
            ? "full"
            : "open";
        return [
          { id: r.id, day, startsAt: r.startsAt, endsAt: r.endsAt, status },
        ];
      });
    }),
  getSchedulesByPackageIdAndDate: publicProcedure
    .input(
      z.object({
        packageId: z.string(),
        date: z.string(),
      }),
    )
    .query(async ({ ctx, input: { date: clientDate, packageId } }) => {
      try {
        const isPackageExist = await db.package.findFirst({
          where: {
            id: packageId,
          },
          select: {
            id: true,
            packageCategory: true,
            isBookableOnline: true,
          },
        });

        if (!isPackageExist) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Package not found!",
          });
        }

        if (isPrivateSailingPackage(isPackageExist)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "This package Cannot booked.",
          });
        }
        const date = parseDateFormatYYYMMDDToNumber(clientDate);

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

        const isSameMonth = isCurrentMonthSameAsRequestedMonth(clientDate);

        const currentServerDate = istToday();

        // Month bounds computed on day keys, then converted to the UTC-midnight
        // Dates a @db.Date column compares against. Previously each bound went
        // day-key string -> date-fns (parsed UTC, shifted to host zone) -> local
        // reformat -> `new Date(...)`, so the window silently moved with the
        // server's timezone.
        const clientDayKey = parseIstDayKey(clientDate);
        if (!clientDayKey) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Date Format is not valid YYYY-MM-DD",
          });
        }

        const dateRange = isSameMonth
          ? {
              // Same month as today: start from today, not the 1st — past days
              // of the current month are not bookable.
              gte: dayKeyToDateColumn(currentServerDate),
              lte: dayKeyToDateColumn(endOfMonthKey(currentServerDate)),
            }
          : {
              gte: dayKeyToDateColumn(startOfMonthKey(clientDayKey)),
              lte: dayKeyToDateColumn(endOfMonthKey(clientDayKey)),
            };

        /**
         * ONE `now` for the whole month read. Every hold in the result is
         * judged against the same instant, so the calendar cannot report a
         * date as full and the next date as free because the clock moved
         * between two rows of one response.
         */
        const now = new Date();

        const data = await db.schedule.findMany({
          where: {
            day: dateRange,
            OR: [
              { packageId },
              /**
               * Closures and exclusive charters, whatever package they belong
               * to. This used to be narrowed by `schedulePackage: packageTime`
               * — "only the closure for THIS package's slot blocks this
               * package". That was already the wrong question (one boat, so any
               * sailing blocks any other) and it is unanswerable now: a closure
               * has no slot and no package. Overlap against the requested
               * package's own departure window is what decides bookability, and
               * `resolveSailingForBooking` makes that call at intent time.
               */
              { scheduleStatus: { in: ["BLOCKED", "EXCLUSIVE"] } },
            ],
          },
          select: {
            packageId: true,
            day: true,
            // The customer-facing calendar renders the departure and gates on
            // it, so it needs the instants, not just the day.
            startsAt: true,
            endsAt: true,
            id: true,
            scheduleStatus: true,
            /**
             * Only bookings that actually hold a seat.
             *
             * Without this `where` the calendar counted EVERY Booking row —
             * including a RESERVED hold whose `holdExpiresAt` had passed. Since
             * 2026-08-decouple-slots writes a Booking row before the customer
             * pays, one abandoned checkout on a nearly-full sailing blacked the
             * date out here while `resolveSailingForBooking`, which does apply
             * the rule, would have sold it. No oversell — the inverse, a
             * phantom full boat.
             */
            Booking: {
              where: seatConsumingBookingWhere(now),
              select: {
                totalBooking: true,
              },
            },
          },
          orderBy: {
            startsAt: "asc",
          },
        });

        const { maxBoatSeat } = await getBookingConfig();

        const schedules = data.filter((fv) => fv.packageId === packageId);

        // Calculate total booked seats for each schedule and filter blocked dates
        const blockedScheduleDateArray = data
          .filter((schedule) => {
            // Check if explicitly blocked or exclusive
            if (
              schedule.scheduleStatus === "BLOCKED" ||
              schedule.scheduleStatus === "EXCLUSIVE"
            ) {
              return true;
            }

            // Check if schedule belongs to the requested package and is at max capacity
            if (schedule.packageId === packageId) {
              const totalBookedSeats = schedule.Booking.reduce(
                (sum, booking) => sum + booking.totalBooking,
                0,
              );
              return totalBookedSeats >= maxBoatSeat;
            }

            return false;
          })
          .map((item) => ({ day: item.day }));

        return { schedules, blockedScheduleDateArray };
      } catch (error) {
        if (error instanceof TRPCError) {
          throw new TRPCError({ code: error.code, message: error.message });
        }
        if (error instanceof PrismaClient) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Something went wrong while retrieving data",
          });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Something unexpected happened.",
        });
      }
    }),
  createRazorPayIntent: publicProcedure
    .input(onlineBookingFormValidator)
    .mutation(async ({ ctx, input }) => {
      const { packageId, scheduleId, selectedScheduleDate } = input;
      await verifyRecaptcha(input.token, {
        missingTokenMessage:
          "Please give access to Recaptcha, or Contact Admins",
        lowScoreMessage:
          "Failed to validate Recaptcha Please try again, or contact admin",
      });
      try {
        const resolved = await resolveSailingForBooking({
          packageId,
          scheduleId,
          selectedScheduleDate,
        });
        const { packageIdExists } = resolved;

        /**
         * Enquiry-only packages take no money through the public form.
         *
         * Checked here rather than inside `resolveSailingForBooking`,
         * which is shared with admin booking-link generation and redemption —
         * those must keep working after a package is switched to enquiry-only,
         * since the admin has already agreed the sale. This procedure is the
         * public path, and it is the only one that should be closed.
         *
         * Covers both deciders below, so it does not matter whether the date
         * already has a schedule.
         */
        if (!packageIdExists.isBookableOnline) {
          throw new TRPCError({
            code: "UNPROCESSABLE_CONTENT",
            message:
              "This package is available by enquiry only, Please contact us to book it.",
          });
        }

        /**
         * One call for both deciders.
         *
         * These were two 260-line functions — CreateBookingForCreateSchedule
         * and CreateBookingForExistingSchedule — differing mainly in whether a
         * Schedule row existed yet. That split is why the lead-time gate lived
         * on one path and not the other for as long as it did: the same
         * customer, package and minute was refused when the date had no row and
         * charged when it did, and most real dates have one.
         *
         * It also reserves the seats before the order is created, so capacity
         * is decided while refusing is still free.
         */
        return await reserveBookingAndCreateOrder({ input, resolved });
      } catch (error) {
        if (error instanceof TRPCError) {
          throw new TRPCError({ code: error.code, message: error.message });
        }
        ErrorLogger(error);
        console.log(error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Something unexpected Happened, Please contact Admins",
        });
      }
    }),

  /**
   * Called when the customer closes the Razorpay modal without paying, so the
   * seats go back on sale now instead of when the hold lapses. Serves the
   * public forms and booking links alike: both reserve through
   * `reserveBookingAndCreateOrder`. See `releaseCheckoutHold` for why it asks
   * Razorpay first and why it needs both ids.
   *
   * No reCAPTCHA: it can only ever shorten a hold the caller already owns, and
   * a failure is harmless — the hold lapses on its own.
   */
  releaseCheckoutHold: publicProcedure
    .input(
      BookingCuidValidator.extend({
        orderId: z.string().regex(/^order_[A-Za-z0-9]{1,40}$/),
      }),
    )
    .mutation(async ({ input }) =>
      releaseCheckoutHold({
        bookingId: input.bookingId,
        orderId: input.orderId,
      }),
    ),

  sendExclusiveBookingMessage: publicProcedure
    .input(exclusivePackageValidator)
    .mutation(async ({ ctx, input }) => {
      const { email, name, phone, token } = input;
      /**
       * if user exists dont create. or else create the user into the database.
       */
      await verifyRecaptcha(token);
      try {
        const isUserExists = await db.user.findFirst({
          where: {
            email,
          },
        });

        if (!isUserExists?.id) {
          await db.user.create({
            data: {
              email,
              name,
              contact: phone,
            },
          });
        }
        const emailCom = await render(
          ExclusiveBookingEmailToAdmin({
            ...input,
            selectedDate: formatDayKey(
              parseIstDayKey(input.selectedDate),
              "dateLongWeekday",
            ),
          }),
        );
        let data = await sendNodeMailerEmail({
          reactEmailComponent: emailCom,
          subject: "Exclusive booking Leads",
          fromEmail: process.env.NEXT_PUBLIC_LEADS_EMAIL,
          toEmail: process.env.NEXT_PUBLIC_ADMIN_EMAIL!,
        });
        if (!data?.messageId) {
          throw new TRPCError({
            code: "SERVICE_UNAVAILABLE",
            message: "Something went wrong while reaching out",
          });
        }
        return true;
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

  searchSchedules: publicProcedure
    .input(
      z.object({
        limit: z.number().optional().default(3),
        cursor: z.string().optional(),
        packageIds: z.string().array().optional(),
        clientDate: z.string().optional(),
      }),
    )
    .query(
      async ({ ctx, input: { packageIds, clientDate, cursor, limit } }) => {
        let reqData = clientDate ?? istToday();

        const isSameMonth = isCurrentMonthSameAsRequestedMonth(reqData);

        const currentServerDate = istToday();

        // Same treatment as getSchedulesByPackageIdAndDate above: month bounds
        // on day keys, converted once to the UTC-midnight Dates a @db.Date
        // column compares against.
        const reqDayKey = parseIstDayKey(reqData) ?? currentServerDate;

        const dateRange = isSameMonth
          ? {
              gte: dayKeyToDateColumn(currentServerDate),
              lte: dayKeyToDateColumn(endOfMonthKey(currentServerDate)),
            }
          : {
              gte: dayKeyToDateColumn(startOfMonthKey(reqDayKey)),
              lte: dayKeyToDateColumn(endOfMonthKey(reqDayKey)),
            };

        const schedules = await db.schedule.findMany({
          where: {
            day: dateRange,
            scheduleStatus: "AVAILABLE",
            packageId: packageIds?.length ? { in: packageIds } : undefined,
          },
          select: {
            packageId: true,
            day: true,
            id: true,
            scheduleStatus: true,
            // The departure is what tells two sailings of one package apart on
            // a date, so search results carry it instead of the slot name.
            startsAt: true,
            endsAt: true,
          },
          cursor: cursor ? { id: cursor } : undefined,
          take: limit + 1,
          /**
           * The second term used to be an empty object — the remains of an
           * `orderBy: { fromTime: "asc" }` removed with the legacy time columns.
           * An empty ordering term is not a tiebreak, so rows sharing a `day`
           * came back in whatever order Postgres chose, and this query is
           * CURSOR-PAGINATED: an unstable order within a day can repeat or skip
           * a schedule across page boundaries.
           *
           * `startsAt` is the replacement (earliest sailing first), with `id` as
           * the final tiebreak so the ordering is total and the cursor is stable.
           */
          orderBy: [{ day: "asc" }, { startsAt: "asc" }, { id: "asc" }],
        });

        // Get unique dates in order
        let nextCursor: typeof cursor | undefined = undefined;
        if (schedules.length > limit) {
          const nextItem = schedules[limit];
          // const nextItem = schedules.pop();
          nextCursor = nextItem ? nextItem.id : undefined;
        }

        // Safe way to access the extra item

        return {
          schedules: schedules.slice(0, limit),
          nextCursor,
          hasNextPage: !!nextCursor,
        };
      },
    ),
  getUserBookingDetails: publicProcedure
    .input(BookingCuidValidator)
    .query(async ({ input: { bookingId } }) => {
      return await getUserBookingDetails(bookingId);
    }),
});
