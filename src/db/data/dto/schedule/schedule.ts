import {
  dayKeyOfDateColumn,
  dayKeyToDateColumn,
  istDayKeyOf,
  istInstant,
  istToday,
  type IstDayKey,
} from "@/lib/datetime";
import { partySize } from "@/lib/helpers/seatConsumption";
import { db } from "@/db";
import { TScheduleBooking } from "@/db/types/TBookingSchedule";
import { isProd } from "@/lib/utils";
import { TScheduleCreateSchema } from "@/lib/validators/ScheduleValidtor";
import {
  isBreakFast,
  isDinner,
  isLunch,
  isSunset,
} from "@/lib/validators/Package";
import { $Enums, Schedule } from "@prisma/client";
import { ErrorLogger } from "@/lib/helpers/PrismaErrorHandler";

export type TGetScheduleWithBookingCountDTO = Awaited<
  ReturnType<typeof getScheduleWithBookingCount>
>;

export async function getScheduleWithBookingCount({
  cursor,
  limit,
}: {
  cursor: string | null | undefined;
  limit: number;
}) {
  const data = await db.schedule.findMany({
    where: {
      // "From today onwards", against the IST calendar — the canonical
      // explanation for all five readers in this file.
      //
      // This was `gte: new Date(Date.now())`, comparing a `@db.Date` column to
      // an instant. The interesting part is what that actually did: Prisma does
      // not send an instant to a date column, it truncates the value to a bare
      // DATE using its UTC fields. So the filter silently meant "day >= the UTC
      // calendar date", not "day >= now" — which is why it looked fine. The UTC
      // date and the IST date agree from 00:00Z to 18:30Z.
      //
      // They disagree for the remaining 5.5 hours. From 18:30Z to midnight UTC
      // — 00:00 to 05:30 IST, when India is already on the next day — the UTC
      // date is still yesterday, so every one of these lists kept offering a day
      // that was over: sailings already sailed, shown as upcoming, with their
      // seat counts. `dayKeyToDateColumn(istToday())` asks the question in the
      // column's own terms, which is the only way to get an answer that does not
      // depend on where the server happens to be.
      day: {
        gte: dayKeyToDateColumn(istToday()),
      },
      scheduleStatus: {
        in: ["AVAILABLE", "EXCLUSIVE"],
      },
    },
    select: {
      id: true,
      day: true,
      startsAt: true,
      endsAt: true,
      scheduleStatus: true,
      Package: {
        select: {
          title: true,
          startMinutesIst: true,
        },
      },
      Booking: {
        select: {
          totalBooking: true,
        },
      },
    },
    cursor: cursor ? { id: cursor } : undefined,
    take: limit + 1,
    orderBy: {
      day: "asc",
    },
  });

  return data;
}

/**
 * Removed by 2026-08-decouple-slots, all four with zero callers:
 *
 *   checkScheduleStatusForTheSelectedDate  (day + slot -> status)
 *   getSchedulePackages                    (WHERE slot IN (BREAKFAST,DINNER,LUNCH))
 *   getSchedule                            (WHERE slot = 'BREAKFAST')
 *   getScheduleByDayOrStatus               (day AND (packageId OR slot))
 *
 * Each existed only to ask "which schedule is the X one on this date", a
 * question with no answer once a date can hold two sailings of the same
 * package. `resolveSailingForBooking` is where that decision lives now, and it
 * answers by time window or explicit id instead.
 */

export async function getScheduleCount({
  FromDate,
  ToDate,
}: {
  FromDate: Date;
  ToDate: Date;
}) {
  const count = await db.schedule.count({
    where: {
      day: {
        gte: FromDate,
        lte: ToDate,
      },
    },
  });
  return count;
}
export type TGetSchedulesByDateRange = Awaited<
  ReturnType<typeof getSchedulesByDateRange>
>;
export type TGetSchedulesByDateRangeExcludingNull = Exclude<
  TGetSchedulesByDateRange,
  null
>;

export async function getSchedulesByDateRange(FromDate: Date, ToDate: Date) {
  try {
    const scheduleData = await db.schedule.findMany({
      where: {
        day: {
          gte: FromDate,
          lte: ToDate,
        },
      },
      select: {
        day: true,
        startsAt: true,
        endsAt: true,
        scheduleStatus: true,
        Package: {
          select: {
            title: true,
            startMinutesIst: true,
          },
        },
      },
      orderBy: {
        day: "asc",
      },
    });
    return scheduleData;
  } catch (error) {
    console.error(error);
    ErrorLogger(error);
    return null;
  }
}

export type TGetBlockedAndAvailableSchedules = Awaited<
  ReturnType<typeof getAvailableSchedules>
>;

export async function getAvailableSchedules({
  fromDate,
  toDate,
}: {
  fromDate: Date;
  toDate: Date;
}) {
  return db.schedule.groupBy({
    by: ["day"],
    where: {
      scheduleStatus: "AVAILABLE",
      day: {
        gte: fromDate,
        lte: toDate,
      },
    },
    // No `_count`. It was `_count: { schedulePackage: true }` and the column is
    // gone; an EMPTY `_count` is not "count nothing", it is a Prisma validation
    // error at RUNTIME — the query throws, the block-multiple-schedules
    // calendar never leaves `isLoading`, and every day cell spins for ever.
    // The only field the caller reads is `day`, which `by` already returns.
  });
}

export type TGetBlockedScheduleDays = Awaited<
  ReturnType<typeof getSchedulesByDateRangeWithBookingCount>
>;

/**
 * Days the boat is closed for the WHOLE day.
 *
 * Feeds the "block multiple schedules" calendar, which says it displays only
 * completely blocked days.
 *
 * Was a `groupBy` with `having: { day: { _count: { equals: 5 } } }` — five
 * BLOCKED rows meaning all five slots shut, which was the only way to close a
 * date under the slot model. A closure is now ONE row carrying a real window,
 * so that count is never 5 and the calendar showed nothing at all.
 *
 * Coverage is summed rather than matched against a single 1440-minute row: the
 * bulk tool writes exactly one full-day closure, but an admin can close
 * 00:00–12:00 and 12:00–24:00 separately and mean the same thing. The exclusion
 * constraint guarantees closures never overlap, so clipped durations can simply
 * be added without merging.
 */
export async function getBlockedScheduleDays({
  fromDate,
  toDate,
}: {
  fromDate: Date;
  toDate: Date;
}) {
  // Widened by a day at each end: a closure that crosses midnight is stored
  // against the day it STARTS, so the one covering `fromDate` may be filed
  // under the day before.
  const rows = await db.schedule.findMany({
    where: {
      scheduleStatus: "BLOCKED",
      startsAt: { not: null },
      endsAt: { not: null },
      day: {
        gte: new Date(fromDate.getTime() - 86_400_000),
        lte: new Date(toDate.getTime() + 86_400_000),
      },
    },
    select: { startsAt: true, endsAt: true },
  });

  const coveredMinutes = new Map<IstDayKey, number>();

  for (const row of rows) {
    if (!row.startsAt || !row.endsAt) continue;

    // Attribute each closure to the IST day(s) it actually covers, clipping at
    // the day boundary, so a 22:00 -> 02:00 closure contributes to both.
    let cursor = row.startsAt;
    while (cursor < row.endsAt) {
      const dayKey = istDayKeyOf(cursor);
      const dayEnd = istInstant(dayKey, MINUTES_IN_IST_DAY);
      const sliceEnd = row.endsAt < dayEnd ? row.endsAt : dayEnd;
      const minutes = (sliceEnd.getTime() - cursor.getTime()) / 60_000;
      coveredMinutes.set(dayKey, (coveredMinutes.get(dayKey) ?? 0) + minutes);
      cursor = sliceEnd;
    }
  }

  const from = istDayKeyOf(fromDate);
  const to = istDayKeyOf(toDate);

  // Array.from rather than spread: tsconfig sets no `target`, so Map iterators
  // need downlevelIteration to spread.
  return Array.from(coveredMinutes.entries())
    .filter(([dayKey, minutes]) => minutes >= MINUTES_IN_IST_DAY && dayKey >= from && dayKey <= to)
    // The caller maps `item.day` through `dayKeyOfDateColumn`, so hand back the
    // same @db.Date shape the groupBy used to return.
    .map(([dayKey]) => ({ day: dayKeyToDateColumn(dayKey) }))
    .sort((a, b) => a.day.getTime() - b.day.getTime());
}

/** A whole IST day in minutes. IST observes no DST, so this is always exact. */
const MINUTES_IN_IST_DAY = 1440;

export type TGetSchedulesByDateRangeWithBookingCount = Exclude<
  Awaited<ReturnType<typeof getSchedulesByDateRangeWithBookingCount>>,
  null
>;

export async function getSchedulesByDateRangeWithBookingCount(
  FromDate: Date,
  ToDate: Date,
) {
  const data = await db.schedule.findMany({
    where: {
      day: {
        gte: new Date(FromDate),
        lte: new Date(ToDate),
      },
      scheduleStatus: {
        in: ["AVAILABLE", "EXCLUSIVE"],
      },
    },
    select: {
      // id: true,
      day: true,
      startsAt: true,
      endsAt: true,
      // schedulePackage: true,
      // scheduleStatus: true,
      Package: {
        select: {
          title: true,
          startMinutesIst: true,
        },
      },
      Booking: {
        select: {
          totalBooking: true,
        },
      },
    },

    orderBy: {
      day: "asc",
    },
  });

  let scheduleBookingData = data.map((item) => ({
    ...item,
    Booking: item.Booking.reduce(
      (total, booking) => total + booking.totalBooking,
      0,
    ),
  }));

  return scheduleBookingData;
}
export async function findScheduleById(scheduleId: string) {
  try {
    const data = await db.schedule.count({
      where: {
        id: scheduleId,
      },
    });

    if (!data) return false;
    return true;
  } catch (error) {
    console.error(error);
    ErrorLogger(error);
    return false;
  }
}
export async function findScheduleToAndFrom(
  scheduleId: string,
  fromScheduleId: string,
) {
  try {
    const data = await db.schedule.findMany({
      where: {
        id: {
          in: [scheduleId, fromScheduleId],
        },
      },
      select: {
        id: true,
      },
    });

    if (!data || !data.length) return false;
    return true;
  } catch (error) {
    console.error(error);
    ErrorLogger(error);
    return false;
  }
}
/**
 * checks if the bookingId exists or not
 *
 * @param bookingId
 * @returns true | false
 */
export async function findBookingById(bookingId: string) {
  try {
    const data = await db.booking.count({
      where: {
        id: bookingId,
      },
    });
    if (!data) return false;
    return true;
  } catch (error) {
    console.error(error);
    ErrorLogger(error);
    return null;
  }
}

export type TScheduleData = Schedule;

/**
 * Upcoming sailings, flat and in running order.
 *
 * Was a record of five slot-named arrays until 2026-08-decouple-slots. That
 * shape could not represent two evening departures on one date — the second had
 * nowhere to go — and it forced every consumer to know the slot vocabulary just
 * to iterate. A list needs neither.
 */
export type TUpcomingSailing = {
  scheduleId: string;
  date: IstDayKey;
  startsAt: Date | null;
  endsAt: Date | null;
  status: $Enums.SCHEDULE_STATUS;
};

export type TgetupComingScheduleDates = TUpcomingSailing[];

export const getManySchedulesAndTotalBookingCount = async () => {
  try {
    const data = await db.schedule.findMany({
      where: {
        // IST day, not the UTC date — see `getScheduleWithBookingCount` above
        // for why those are not the same question. This one feeds the admin
        // dashboard's boat-occupancy list, so the stale day arrived complete
        // with its booking totals and read as live demand.
        day: {
          gte: dayKeyToDateColumn(istToday()),
        },
        scheduleStatus: {
          in: ["AVAILABLE", "EXCLUSIVE"],
        },
      },
      orderBy: {
        day: "asc",
      },
      select: {
        id: true,
        day: true,
        startsAt: true,
        endsAt: true,
        scheduleStatus: true,
        Package: {
          select: {
            title: true,
          },
        },
        Booking: {
          select: {
            totalBooking: true,
          },
        },
      },
    });

    let scheduleBookingData = data.map((item) => ({
      ...item,
      Booking: item.Booking.reduce(
        (total, booking) => total + booking.totalBooking,
        0,
      ),
    }));
    return scheduleBookingData;
  } catch (error) {
    console.log(error);
  }
};
export type TGetManySchedulesAndTotalBookingCount = Awaited<
  ReturnType<typeof getManySchedulesAndTotalBookingCount>
>;
export const getupComingScheduleDates = async () => {
  try {
    const data = await db.schedule.findMany({
      where: {
        // IST day, not the UTC date — see `getScheduleWithBookingCount` above.
        // This is the worst of the five to get wrong: `take: 60` is applied
        // AFTER the filter, so a stale day does not merely appear at the top of
        // the upcoming list, it consumes slots that a real future sailing would
        // otherwise have had.
        day: {
          gte: dayKeyToDateColumn(istToday()),
        },
      },
      select: {
        id: true,
        day: true,
        startsAt: true,
        endsAt: true,
        scheduleStatus: true,
      },
      // Ordered here rather than by the caller: `take` without an order is an
      // arbitrary 60 rows, which used to be masked by the per-slot bucketing.
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: 60,
    });

    return data.map((item) => ({
      scheduleId: item.id,
      date: dayKeyOfDateColumn(item.day),
      startsAt: item.startsAt,
      endsAt: item.endsAt,
      status: item.scheduleStatus,
    })) satisfies TgetupComingScheduleDates;
  } catch (error) {
    console.log("ERROR TRACE-: schedule.ts", "\n", error);
    return null;
  }
};

export const getSchedulesByDateOrNow = async (ScheduleDate: string) => {
  const schedule = await db.schedule.findMany({
    where: {
      day: new Date(ScheduleDate),
    },
  });

  if (schedule.length < 0) {
    return null;
  }
  return schedule;
};

export type TGetAllSchedules = Awaited<ReturnType<typeof getAllSchedules>>;

export const getAllSchedules = async () => {
  try {
    const schedules = await db.schedule.findMany({
      where: {
        // IST day, not the UTC date — see `getScheduleWithBookingCount` above.
        day: {
          gte: dayKeyToDateColumn(istToday()),
        },
      },
      select: {
        id: true,
        day: true,
        startsAt: true,
        endsAt: true,
        scheduleStatus: true,
        Package: {
          select: {
            title: true,
          },
        },
        Booking: {
          select: {
            id: true,
            numOfAdults: true,
            numOfBaby: true,
            numOfChildren: true,
          },
        },
      },
    });

    // type TFormattedSchedules ={
    //   fromTime: string | null;
    //   toTime: string | null;
    //   id: string;
    //   day: Date;
    //   schedulePackage: string;
    //   scheduleStatus: string;
    //   Package: {
    //       id: string,
    //       description: string
    //   } | null;
    //   childCount: number
    //   adultCount: number
    //   babyCount: number
    // }[]

    // const formattedSchedules: TFormattedSchedules = [];
    // for(let i = 0 ; i < schedules.length; i++){
    //   let formattedCount = 0;
    //   for(let j = 0; j< schedules[i].Booking.length; j++ ){
    //     const temp = schedules[i].Booking[j].numOfAdults + schedules[i].Booking[j].numOfChildren + schedules[i].Booking[j].numOfBaby;
    //     formattedCount += temp
    //     j++
    //   }
    //   formattedSchedules.push({

    //   })
    //   i++
    // }

    if (!schedules) return null;
    return schedules;
  } catch (error) {
    console.log("failed to fetch all schedules", error);
    return null;
  }
};

export const getSchedulesAndBookingByDate = async () => {
  const schedules = await db.schedule.findMany({
    where: {
      // IST day, not the UTC date — see `getScheduleWithBookingCount` above.
      day: {
        gte: dayKeyToDateColumn(istToday()),
      },
    },
    select: {
      day: true,
      startsAt: true,
      endsAt: true,
      scheduleStatus: true,
      id: true,
      Package: {
        select: {
          id: true,
          title: true,
        },
      },
      Booking: {
        select: {
          numOfAdults: true,
          numOfBaby: true,
          numOfChildren: true,
        },
      },
    },
  });
  if (!schedules) {
    return null;
  }
  const formattedData: TScheduleBooking[] = [];
  for (const schedule of schedules) {
    let { Booking, ...rest } = schedule;
    // `=` rather than `+=` here until 2026-08-decouple-slots, so a schedule with
    // several bookings reported only the LAST party's size. Every multi-booking
    // sailing looked emptier than it was.
    const bookedSeats = Booking.reduce((total, b) => total + partySize(b), 0);
    formattedData.push({
      ...rest,
      bookedSeats: bookedSeats,
    });
  }
  return formattedData;
};
export type TGetBookingsByScheduleId = Awaited<
  ReturnType<typeof getBookingsByScheduleId>
>;

export async function getBookingsByScheduleId(id: string) {
  try {
    const data = await db.booking.findMany({
      where: {
        scheduleId: id,
      },
      select: {
        id: true,
        createdAt: true,
        description: true,
        numOfAdults: true,
        numOfBaby: true,
        numOfChildren: true,
        user: {
          select: {
            id: true,
            contact: true,
            email: true,
            name: true,
          },
        },
        schedule: {
          select: {
            day: true,
            startsAt: true,
            endsAt: true,
          },
        },
        payment: {
          select: {
            advancePaid: true,
            discount: true,
            totalAmount: true,
            modeOfPayment: true,
          },
        },
      },
    });
    if (!data) {
      return null;
    }
    return data;
  } catch (error) {
    console.log("failed to fetch all booking of specific id", error);
    return null;
  }
}

export type TGetRecentBookingInfo = Awaited<
  ReturnType<typeof getRecentBookings>
>;

export async function getRecentBookings({
  cursor,
  limit,
  search,
}: {
  cursor: string | null | undefined;
  limit: number;
  search?: string;
}) {
  const data = await db.booking.findMany({
    where: {
      OR: [
        {
          id: {
            contains: search,
            mode: "insensitive",
          },
        },
        {
          user: {
            name: {
              contains: search,
              mode: "insensitive", // Case-insensitive search
            },
          },
        },
        {
          user: {
            email: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
        {
          user: {
            contact: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
      ],
    },
    select: {
      id: true,
      createdAt: true,
      numOfAdults: true,
      numOfBaby: true,
      numOfChildren: true,
      totalBooking: true,
      scheduleId: true,
      user: {
        select: {
          contact: true,
          email: true,
          id: true,
          name: true,
        },
      },
      payment: {
        select: {
          totalAmount: true,
          advancePaid: true,
          modeOfPayment: true,
        },
      },
      schedule: {
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          packageId: true,
          day: true,
          Package: {
            select: {
              title: true,
              startMinutesIst: true,
            },
          },
        },
      },
    },
    cursor: cursor ? { id: cursor } : undefined,
    take: limit + 1,
    orderBy: {
      createdAt: "desc",
    },
  });

  return data;
}
