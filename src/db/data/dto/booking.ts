import { db } from "@/db";
import { ChangeType } from "@/db/types/TBookingSchedule";
import { dayKeyToDateColumn, istToday } from "@/lib/datetime";
import { ErrorLogger } from "@/lib/helpers/PrismaErrorHandler";
import { seatConsumingBookingWhere } from "@/lib/helpers/seatConsumption";

export async function getAllBookingDataFromToday() {
  try {
    const data = await db.schedule.findMany({
      where: {
        // "From today onwards" means the IST calendar day, because `day` IS a
        // calendar day — `@db.Date`, stored as UTC midnight.
        //
        // Was `gte: new Date(Date.now())`. Prisma truncates a value bound to a
        // date column to a bare DATE on its UTC fields, so that filter really
        // meant "day >= the UTC calendar date". Between 18:30Z and midnight UTC
        // — 00:00 to 05:30 IST — the UTC date still names yesterday, and this
        // reader handed back a finished day's bookings: contact details, party
        // sizes and payment rows for sailings that had already gone. See
        // `getScheduleWithBookingCount` in dto/schedule/schedule.ts for the full
        // account; the same mistake was at six sites.
        day: {
          gte: dayKeyToDateColumn(istToday()),
        },
      },
      select: {
        Booking: {
          select: {
            description: true,
            numOfAdults: true,
            numOfBaby: true,
            numOfChildren: true,
            user: {
              select: {
                email: true,
                contact: true,
              },
            },
            payment: {
              select: {
                advancePaid: true,
                discount: true,
                modeOfPayment: true,
                totalAmount: true,
                baseAmount: true,
                gstRate: true,
                gstAmount: true,
              },
            },
          },
        },
      },
    });

    if (!data) {
      return null;
    }

    return data;
  } catch (error) {
    ErrorLogger(error);
    return null;
  }
}

export type TGetBookedDetails = Awaited<ReturnType<typeof getBookedDetails>>;

export async function getBookedDetails(bookingId: string) {
  try {
    const data = await db.booking.findUnique({
      where: {
        id: bookingId,
      },
      select: {
        id: true,
        scheduleId: true,
        numOfAdults: true,
        numOfChildren: true,
        numOfBaby: true,
        description: true,
        user: {
          select: {
            name: true,
            email: true,
            contact: true,
          },
        },
        payment: {
          select: {
            advancePaid: true,
            discount: true,
            modeOfPayment: true,
            totalAmount: true,
            baseAmount: true,
            gstRate: true,
            gstAmount: true,
          },
        },
      },
    });

    if (!data) return null;
    return data;
  } catch (error) {
    ErrorLogger(error);
    return null;
  }
}

/**
 * Seats currently held on a schedule.
 *
 * Since 2026-08-decouple-slots this is NOT "count every booking row": a row can
 * now exist before it is paid. The filter comes from `seatConsumingBookingWhere`
 * so this and the payment-time FOR UPDATE guard cannot drift.
 */
export const totalBookedSeats = async (scheduleId: string) => {
  try {
    const unformattedCount = await db.booking.findMany({
      where: {
        scheduleId,
        ...seatConsumingBookingWhere(),
      },
      select: {
        numOfAdults: true,
        numOfBaby: true,
        numOfChildren: true,
        totalBooking: true,
      },
    });

    if (!unformattedCount.length) {
      return 0;
    }
    let formattedCount = unformattedCount.reduce(
      (total, booking) => total + booking.totalBooking,
      0,
    );

    return formattedCount;
  } catch (error) {
    ErrorLogger(error);
    return -1;
  }
};

export async function BookingSchedulesTotalCounts(scheduleId: string) {
  try {
    const AllCountOfFromSchedule = await db.booking.findMany({
      where: {
        scheduleId,
      },
      select: {
        totalBooking: true,
      },
    });
    return AllCountOfFromSchedule;
  } catch (error) {
    return null;
  }
}
export async function BookingTotalCount(bookingid: string) {
  try {
    const AllCount = await db.booking.findUnique({
      where: {
        id: bookingid,
      },
      select: {
        totalBooking: true,
      },
    });
    return AllCount;
  } catch (error) {
    return null;
  }
}

export type TGetUserBookingDetailsExcludedNull = Exclude<
  TRawGetUserBookingDetails,
  null
>;

export type TGetUserBookingDetails = TGetUserBookingDetailsExcludedNull | null;

export type TRawGetUserBookingDetails = Awaited<
  ReturnType<typeof getUserBookingDetails>
>;

export async function getUserBookingDetails(BookingId: string) {
  return await db.booking.findUnique({
    where: {
      id: BookingId,
    },
    select: {
      // relations
      user: true,
      payment: true,
      schedule: {
        select: {
          day: true,
          startsAt: true,
          endsAt: true,
          Package: {
            select: {
              adultPrice: true,
              childPrice: true,
              duration: true,
              startMinutesIst: true,
              packageCategory: true,
            },
          },
        },
      },
      // direct children
      id: true,
      /**
       * The /success page polls this until the webhook confirms the booking.
       *
       * Load-bearing since 2026-08-decouple-slots: the row now EXISTS from the
       * moment the Razorpay order is created, as a RESERVED hold. Before that,
       * "a row came back" and "the payment landed" were the same event, and the
       * page stopped polling on the first row it saw. Without this field it
       * would stop on the reservation and render a ticket for an unpaid
       * booking — or, since `ticket.ts` refuses one with no Payments row,
       * render nothing at all.
       */
      status: true,
      numOfAdults: true,
      numOfBaby: true,
      numOfChildren: true,
      createdAt: true,
      updatedAt: true,
    },
  });
}
