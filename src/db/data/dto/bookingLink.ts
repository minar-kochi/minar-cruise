import "server-only";
import { db } from "@/db";
import { notEnquiryOnlyCustom } from "@/db/data/dto/package";
import { dayKeyToDateColumn, istToday } from "@/lib/datetime";
import { ErrorLogger } from "@/lib/helpers/PrismaErrorHandler";
import { computeBookingLinkQuote } from "@/lib/helpers/bookingLink/quote";
import { getBookingConfig } from "@/lib/helpers/config/getBookingConfig";
import { seatConsumingBookingWhere } from "@/lib/helpers/seatConsumption";
import { publicAmenitiesSelect } from "./amenities";
import { $Enums, Prisma } from "@prisma/client";

/**
 * The package fields the customer-facing /book/[token] page renders. Mirrors
 * the shape `getPackageById` selects, but keyed by id rather than slug.
 */
const linkPackageSelect = {
  id: true,
  title: true,
  description: true,
  packageCategory: true,
  duration: true,
  startMinutesIst: true,
  slug: true,
  amenities: { select: publicAmenitiesSelect },
  packageImage: {
    select: {
      image: {
        select: { url: true, alt: true, id: true },
      },
    },
  },
} satisfies Prisma.PackageSelect;

export type TBookingLinkByToken = Awaited<
  ReturnType<typeof getBookingLinkByToken>
>;

export async function getBookingLinkByToken(token: string) {
  try {
    return await db.bookingLink.findUnique({
      where: { token },
      include: {
        Package: { select: linkPackageSelect },
        schedule: {
          select: {
            id: true,
            day: true,
            scheduleStatus: true,
            startsAt: true,
            endsAt: true,
          },
        },
      },
    });
  } catch (error) {
    ErrorLogger(error);
    return null;
  }
}

/**
 * Read the pricing context the order.paid webhook needs to split a payment
 * into "collected now" vs "full booking value".
 *
 * Prefers the total that was persisted when the Razorpay order was created —
 * that is the number the customer actually saw. Falls back to recomputing from
 * the price snapshot when the stored quote belongs to a different order (e.g.
 * the customer abandoned one attempt and started another), which is why the
 * snapshot columns exist at all.
 *
 * Returns null when the link is unknown, so the caller can fall back to
 * treating the payment as an ordinary full-payment booking rather than failing
 * a webhook for money that has already been captured.
 */
export async function getBookingLinkForWebhook({
  bookingLinkId,
  razorpayOrderId,
  adultCount,
  childCount,
}: {
  bookingLinkId: string;
  razorpayOrderId: string;
  adultCount: number;
  childCount: number;
}): Promise<{ quotedTotalPaise: number; gstRate: number } | null> {
  try {
    const link = await db.bookingLink.findUnique({
      where: { id: bookingLinkId },
    });
    if (!link) return null;

    if (link.razorpayOrderId === razorpayOrderId && link.quotedTotalPaise) {
      return {
        quotedTotalPaise: link.quotedTotalPaise,
        gstRate: link.gstRate,
      };
    }

    /**
     * Razorpay has been known to return note values as strings, so coerce
     * before doing arithmetic with them.
     */
    const quote = computeBookingLinkQuote({
      adultPricePaise: link.adultPricePaise,
      childPricePaise: link.childPricePaise,
      gstRate: link.gstRate,
      adultCount: Number(adultCount) || 0,
      childCount: Number(childCount) || 0,
      paymentType: link.paymentType,
      advancePercent: link.advancePercent,
    });

    return { quotedTotalPaise: quote.fullTotalPaise, gstRate: link.gstRate };
  } catch (error) {
    ErrorLogger(error);
    return null;
  }
}

export type TSelectableScheduleRaw = Awaited<
  ReturnType<typeof getSelectableSchedulesForLink>
>["schedules"][number];

/**
 * What a client component receives. Identical to the server type: superjson
 * revives Dates as real Date objects, so no string substitution is needed.
 */
export type TSelectableSchedule = TSelectableScheduleRaw;

/**
 * Upcoming schedules an admin can issue a booking link against — the same list
 * they see under Manage Schedules, but carrying the package prices and the
 * seats already taken so the picker can show what is actually bookable.
 *
 * Only AVAILABLE schedules with a package attached: BLOCKED and EXCLUSIVE ones
 * are rejected at pay time, and a schedule with no package has no price to
 * snapshot.
 */
export async function getSelectableSchedulesForLink({
  cursor,
  limit = 20,
}: {
  cursor?: string | null;
  limit?: number | null;
}) {
  const take = limit ?? 20;

  // One instant for the whole page, so two rows cannot straddle expiry.
  const now = new Date();

  const rows = await db.schedule.findMany({
    take: take + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    where: {
      // A schedule stays pickable for the rest of its own IST day.
      //
      // This was `startOfToday()`, a local helper that did `new Date()` then
      // `setHours(0, 0, 0, 0)` — host-local midnight. Two things hid how wrong
      // that was. Prisma truncates a value bound to a `@db.Date` column to a
      // bare DATE on its UTC fields, and on a server running UTC local midnight
      // already IS that date, so the helper looked correct in every environment
      // anyone ran it in.
      //
      // Off UTC it is not. Local midnight for the host's current day lands on
      // either side of the UTC date boundary depending on the offset — at +14 it
      // is the previous UTC date for 14 hours a day, at -3:30 for 3.5 — so the
      // picker drifts a day and offers an admin a sailing that has already
      // sailed, which the pay-time guards would then reject. And even on UTC it
      // inherited the same 18:30Z-to-midnight stale-day window as the five
      // readers in dto/schedule/schedule.ts, because host-local midnight tracks
      // the UTC date rather than the IST one.
      day: { gte: dayKeyToDateColumn(istToday()) },
      scheduleStatus: "AVAILABLE",
      packageId: { not: null },
      // Same set the booking resolver will accept — see
      // `findPackageByIdExcludingCustomAndExclusive`.
      Package: {
        packageCategory: { not: "EXCLUSIVE" },
        ...notEnquiryOnlyCustom,
      },
    },
    orderBy: [{ day: "asc" }, { startsAt: "asc" }],
    select: {
      id: true,
      day: true,
      startsAt: true,
      endsAt: true,
      scheduleStatus: true,
      Package: {
        select: {
          id: true,
          title: true,
          packageCategory: true,
          adultPrice: true,
          childPrice: true,
          duration: true,
          startMinutesIst: true,
        },
      },
      /**
       * Only bookings that actually hold a seat — same rule the money paths
       * use. Counting every row here over-reported `seatsBooked` and
       * under-reported `seatsLeft`, so an admin picking a sailing for a payment
       * link saw a fuller boat than the one the customer would be sold. Its
       * sibling read, `bookingLink.ts`'s `getBookingLinkByToken`, already went
       * through `totalBookedSeats` and was correct — the two halves of one
       * feature disagreed.
       */
      Booking: { where: seatConsumingBookingWhere(now), select: { totalBooking: true } },
    },
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  const { maxBoatSeat } = await getBookingConfig();
  const schedules = page.map(({ Booking, ...schedule }) => {
    const seatsBooked = Booking.reduce((sum, b) => sum + b.totalBooking, 0);
    return {
      ...schedule,
      seatsBooked,
      seatsLeft: Math.max(0, maxBoatSeat - seatsBooked),
    };
  });

  return {
    schedules,
    nextCursor: hasMore ? schedules[schedules.length - 1]?.id : undefined,
  };
}

export type TBookingLinkListItem = Awaited<
  ReturnType<typeof listBookingLinks>
>["items"][number];

/**
 * The WHERE for one status filter, evaluated at ONE instant.
 *
 * Expiry is lazy: nothing sweeps a lapsed link to EXPIRED, so an ACTIVE row
 * whose `expiresAt` has passed is already dead (`isBookingLinkExpired` refuses
 * it at checkout). Filtering on the stored enum alone listed those under
 * "Active" with an "Expired" badge, and hid them from "Expired". The boundary
 * matches `isBookingLinkExpired`: expired when `expiresAt <= now`.
 */
export function bookingLinkStatusWhere(
  status: $Enums.BOOKING_LINK_STATUS | "ALL",
  now: Date,
): Prisma.BookingLinkWhereInput | undefined {
  switch (status) {
    case "ALL":
      return undefined;
    case "ACTIVE":
      return { status: "ACTIVE", expiresAt: { gt: now } };
    case "EXPIRED":
      return {
        OR: [
          { status: "EXPIRED" },
          { status: "ACTIVE", expiresAt: { lte: now } },
        ],
      };
    default:
      return { status };
  }
}

/** The status an operator should see: a lapsed ACTIVE link reads EXPIRED. */
export function effectiveBookingLinkStatus(
  status: $Enums.BOOKING_LINK_STATUS,
  expiresAt: Date,
  now: Date,
): $Enums.BOOKING_LINK_STATUS {
  return status === "ACTIVE" && expiresAt.getTime() <= now.getTime()
    ? "EXPIRED"
    : status;
}

export async function listBookingLinks({
  cursor,
  limit = 20,
  status = "ALL",
  now = new Date(),
}: {
  cursor?: string | null;
  limit?: number | null;
  status?: $Enums.BOOKING_LINK_STATUS | "ALL";
  /** One instant for both the filter and each row's effectiveStatus. */
  now?: Date;
}) {
  const take = limit ?? 20;

  /**
   * Keyset, not Prisma's `cursor` + `skip: 1`.
   *
   * `cursor` finds the cursor row and skips ONE row after it — which only works
   * while that row still matches the WHERE. Under "Active" it stops matching
   * the moment its `expiresAt` passes (every page evaluates a fresh `now`), and
   * `skip: 1` then discards the first row that does match: one live link
   * silently missing from the list. Seeking past (createdAt, id) needs nothing
   * from the cursor row except its position, so a row that has since changed
   * filter, or been paid, cannot shift the page. The wire format is unchanged:
   * the cursor is still the last row's id.
   */
  let after: Prisma.BookingLinkWhereInput | undefined;
  if (cursor) {
    const from = await db.bookingLink.findUnique({
      where: { id: cursor },
      select: { createdAt: true },
    });
    // The cursor row was deleted: nothing can be placed after it reliably.
    if (!from) return { items: [], nextCursor: undefined };
    after = {
      OR: [
        { createdAt: { lt: from.createdAt } },
        { createdAt: from.createdAt, id: { lt: cursor } },
      ],
    };
  }
  const statusWhere = bookingLinkStatusWhere(status, now);

  const rows = await db.bookingLink.findMany({
    take: take + 1,
    where: { AND: [statusWhere ?? {}, after ?? {}] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      token: true,
      status: true,
      scheduleDay: true,
      scheduleStartsAt: true,
      scheduleEndsAt: true,
      paymentType: true,
      advancePercent: true,
      quotedTotalPaise: true,
      payableNowPaise: true,
      prefillName: true,
      prefillPhone: true,
      prefillEmail: true,
      expiresAt: true,
      bookingId: true,
      paidAt: true,
      createdAt: true,
      scheduleId: true,
      Package: { select: { title: true } },
    },
  });

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  return {
    items: page.map((row) => ({
      ...row,
      effectiveStatus: effectiveBookingLinkStatus(row.status, row.expiresAt, now),
    })),
    nextCursor: hasMore ? page[page.length - 1]?.id : undefined,
  };
}
