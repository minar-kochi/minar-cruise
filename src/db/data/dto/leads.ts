import "server-only";
import { db } from "@/db";
import { $Enums, Prisma } from "@prisma/client";

/**
 * Abandoned checkouts, as leads an admin can call back (Admin > Leads).
 *
 * A lead is a booking that reserved seats and was never paid: RESERVED with its
 * hold over (released when the customer closed the payment window, or lapsed
 * when they left the page), or EXPIRED. A hold that is still live is NOT a
 * lead — that customer may be typing their card number right now.
 *
 * Nothing is copied anywhere: the customer, the cruise and the party size are
 * already on the reserved booking, which is exactly why reserving before
 * payment made this page possible.
 *
 * ## "Booked later"
 *
 * Most abandoned checkouts are followed by a retry that went through. Calling
 * someone who already paid is the worst outcome of this page, so every row
 * carries `bookedLater`: a CONFIRMED booking created at or after this one, by
 * the same phone number (last ten digits, so "+91 98…" and "98…" match) or the
 * same email. It is derived on read rather than stored, so a booking made by
 * phone or through a booking link counts too, with nothing to keep in step.
 *
 * ## The queues
 *
 *   TO_CALL     nobody has called yet, or a call-back time has arrived
 *   CALL_LATER  "no answer" / "spoke, call back" with a time still ahead
 *   BOOKED      paid later, or marked booked
 *   CLOSED      "not interested" or "gave up" — set by a person, never by time
 *
 * A lead that does not answer is never closed by the system: "no answer"
 * always schedules the next attempt, and only a person can give up on it.
 *
 * ## Two kinds of lead, one queue
 *
 *   CHECKOUT   an abandoned checkout; follow-up lives on the Booking row
 *   CALL_LIST  a person added from Admin > Customers (a 2025 drop-out, a past
 *              customer to invite back); follow-up lives on CallListEntry
 *
 * Both carry the same follow-up columns, so the queues, ordering and paging
 * below treat them identically.
 */

export const LEAD_KINDS = ["ALL", "CHECKOUT", "CALL_LIST"] as const;
export type TLeadKindFilter = (typeof LEAD_KINDS)[number];

export const LEAD_FILTERS = [
  "TO_CALL",
  "CALL_LATER",
  "BOOKED",
  "CLOSED",
  "ALL",
] as const;
export type TLeadFilter = (typeof LEAD_FILTERS)[number];

/** Which queue a lead sits in. Booked wins over whatever the admin last set. */
export type TLeadState = Exclude<TLeadFilter, "ALL">;

export type TLeadRow = {
  id: string;
  kind: "CHECKOUT" | "CALL_LIST";
  /** CALL_LIST only: why they were added, and from which kind of list. */
  source: $Enums.CALL_SOURCE | null;
  reason: string | null;
  createdAt: Date;
  numOfAdults: number;
  numOfChildren: number;
  numOfBaby: number;
  quotedTotalPaise: number | null;
  holdExpiresAt: Date | null;
  holdReleasedAt: Date | null;
  checkoutFailureReason: string | null;
  leadStatus: $Enums.LEAD_STATUS | null;
  leadNote: string | null;
  leadUpdatedAt: Date | null;
  followUpAt: Date | null;
  callAttempts: number;
  name: string;
  email: string | null;
  contact: string | null;
  scheduleId: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  packageTitle: string | null;
  viaBookingLink: boolean;
  bookedLater: boolean;
};

// Last ten digits of a phone number, or '' — the shape both sides are compared in.
const digits10 = (col: Prisma.Sql) =>
  Prisma.sql`right(regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'), 10)`;

/**
 * "Paid at or after this lead" — the `bookedLater` test — as two lookups built
 * once per query: the latest CONFIRMED booking per normalised phone, and per
 * email. Each lead then needs one hash join per side instead of an EXISTS that
 * re-normalised every confirmed customer's phone for every lead (thousands of
 * regexp calls per lead once Customers fills the call list).
 *
 * Same answer: a confirmed booking at or after the lead exists exactly when the
 * latest one for that phone or email is at or after it.
 */
const PAID_LOOKUPS = Prisma.sql`
  paid_phone AS (
    SELECT ${digits10(Prisma.sql`u2.contact`)} AS ph, max(b2."createdAt") AS last_at
      FROM "Booking" b2
      JOIN "User" u2 ON u2.id = b2."userId"
     WHERE b2.status = 'CONFIRMED'
       AND length(${digits10(Prisma.sql`u2.contact`)}) = 10
     GROUP BY 1
  ),
  paid_email AS (
    SELECT lower(u2.email) AS em, max(b2."createdAt") AS last_at
      FROM "Booking" b2
      JOIN "User" u2 ON u2.id = b2."userId"
     WHERE b2.status = 'CONFIRMED'
       AND nullif(trim(u2.email), '') IS NOT NULL
     GROUP BY 1
  )`;

/** Joins for the lookups above, against the lead's user `u`. */
const PAID_JOINS = Prisma.sql`
  LEFT JOIN paid_phone pp ON pp.ph = ${digits10(Prisma.sql`u.contact`)}
  LEFT JOIN paid_email pe ON nullif(trim(u.email), '') IS NOT NULL
                         AND pe.em = lower(u.email)`;

const paidSince = (since: Prisma.Sql) =>
  Prisma.sql`(coalesce(pp.last_at >= ${since}, false) OR coalesce(pe.last_at >= ${since}, false))`;

function leadsCte(now: Date) {
  return Prisma.sql`
    WITH ${PAID_LOOKUPS},
    lead AS (
      SELECT
        b.id,
        'CHECKOUT'::text   AS kind,
        NULL::"CALL_SOURCE" AS source,
        NULL::text         AS reason,
        b."createdAt",
        b."numOfAdults",
        b."numOfChildren",
        b."numOfBaby",
        b."quotedTotalPaise",
        b."holdExpiresAt",
        b."holdReleasedAt",
        b."checkoutFailureReason",
        b."leadStatus",
        b."leadNote",
        b."leadUpdatedAt",
        b."followUpAt",
        b."callAttempts",
        u.name,
        u.email,
        u.contact,
        s.id         AS "scheduleId",
        s."startsAt",
        s."endsAt",
        p.title      AS "packageTitle",
        EXISTS (
          SELECT 1 FROM "BookingLink" l WHERE l."reservedBookingId" = b.id
        ) AS "viaBookingLink",
        ${paidSince(Prisma.sql`b."createdAt"`)} AS "bookedLater"
      FROM "Booking" b
      JOIN "User" u     ON u.id = b."userId"
      JOIN "Schedule" s ON s.id = b."scheduleId"
      LEFT JOIN "Package" p ON p.id = s."packageId"
      ${PAID_JOINS}
      WHERE (b.status = 'RESERVED' AND b."holdExpiresAt" <= ${now})
         OR b.status = 'EXPIRED'

      UNION ALL

      SELECT
        e.id,
        'CALL_LIST'::text,
        e.source,
        e.reason,
        e."createdAt",
        0, 0, 0,
        NULL::int,
        NULL::timestamptz(3),
        NULL::timestamptz(3),
        NULL::text,
        e."leadStatus",
        e."leadNote",
        e."leadUpdatedAt",
        e."followUpAt",
        e."callAttempts",
        u.name,
        u.email,
        u.contact,
        NULL::text,
        NULL::timestamptz(3),
        NULL::timestamptz(3),
        NULL::text,
        false,
        ${paidSince(Prisma.sql`e."createdAt"`)}
      FROM "CallListEntry" e
      JOIN "User" u ON u.id = e."userId"
      ${PAID_JOINS}
    )`;
}

function kindSql(kind: TLeadKindFilter): Prisma.Sql {
  return kind === "ALL" ? Prisma.sql`TRUE` : Prisma.sql`kind = ${kind}`;
}

const CLOSED_STATUSES = Prisma.sql`('NOT_INTERESTED', 'GAVE_UP')`;

function filterSql(filter: TLeadFilter, now: Date): Prisma.Sql {
  const open = Prisma.sql`NOT "bookedLater"
    AND "leadStatus" IS DISTINCT FROM 'CONVERTED'
    AND ("leadStatus" IS NULL OR "leadStatus" NOT IN ${CLOSED_STATUSES})`;
  switch (filter) {
    case "TO_CALL":
      return Prisma.sql`${open} AND ("followUpAt" IS NULL OR "followUpAt" <= ${now})`;
    case "CALL_LATER":
      return Prisma.sql`${open} AND "followUpAt" > ${now}`;
    case "CLOSED":
      return Prisma.sql`NOT "bookedLater" AND "leadStatus" IN ${CLOSED_STATUSES}`;
    case "BOOKED":
      return Prisma.sql`("bookedLater" OR "leadStatus" = 'CONVERTED')`;
    case "ALL":
      return Prisma.sql`TRUE`;
  }
}

/**
 * The order each queue is worked in.
 *
 *   TO_CALL     most recently callable first: a call-back that just came due
 *               sits with the freshest abandoned checkouts, both hot
 *   CALL_LATER  next call-back first
 *   the rest    newest checkout first
 */
function sortFor(filter: TLeadFilter): { at: Prisma.Sql; dir: "ASC" | "DESC" } {
  switch (filter) {
    case "TO_CALL":
      return { at: Prisma.sql`coalesce("followUpAt", "createdAt")`, dir: "DESC" };
    case "CALL_LATER":
      return { at: Prisma.sql`"followUpAt"`, dir: "ASC" };
    default:
      return { at: Prisma.sql`"createdAt"`, dir: "DESC" };
  }
}

/** The queue a row belongs to. Must agree with `filterSql`. */
export function leadState(
  row: {
    leadStatus: $Enums.LEAD_STATUS | null;
    bookedLater: boolean;
    followUpAt: Date | null;
  },
  now: Date,
): TLeadState {
  if (row.bookedLater || row.leadStatus === "CONVERTED") return "BOOKED";
  if (row.leadStatus === "NOT_INTERESTED" || row.leadStatus === "GAVE_UP")
    return "CLOSED";
  if (row.followUpAt && row.followUpAt > now) return "CALL_LATER";
  return "TO_CALL";
}

export async function listLeads({
  cursor,
  limit = 20,
  filter = "TO_CALL",
  kind = "ALL",
  now = new Date(),
}: {
  cursor?: string | null;
  limit?: number | null;
  filter?: TLeadFilter;
  kind?: TLeadKindFilter;
  /** One instant for "has this hold ended" and "is this call due" across the page. */
  now?: Date;
}) {
  const take = limit ?? 20;
  const { at, dir } = sortFor(filter);

  // Keyset on (sort instant, id), for the reason listBookingLinks documents: a
  // row that changes queue between pages must not shift the next page. The
  // cursor's position is read back through the same expression, so it works
  // for every queue's ordering.
  let after = Prisma.sql`TRUE`;
  if (cursor) {
    const [from] = await db.$queryRaw<{ at: Date }[]>`
      ${leadsCte(now)}
      SELECT ${at} AS at FROM lead WHERE id = ${cursor}`;
    if (!from) return { items: [], nextCursor: undefined };
    after =
      dir === "DESC"
        ? Prisma.sql`(${at} < ${from.at} OR (${at} = ${from.at} AND id < ${cursor}))`
        : Prisma.sql`(${at} > ${from.at} OR (${at} = ${from.at} AND id > ${cursor}))`;
  }

  const order =
    dir === "DESC"
      ? Prisma.sql`ORDER BY ${at} DESC, id DESC`
      : Prisma.sql`ORDER BY ${at} ASC, id ASC`;

  const rows = await db.$queryRaw<TLeadRow[]>`
    ${leadsCte(now)}
    SELECT * FROM lead
     WHERE ${filterSql(filter, now)} AND ${kindSql(kind)} AND ${after}
     ${order}
     LIMIT ${take + 1}`;

  const hasMore = rows.length > take;
  const page = hasMore ? rows.slice(0, take) : rows;

  return {
    items: page.map((row) => ({ ...row, state: leadState(row, now) })),
    nextCursor: hasMore ? page[page.length - 1]?.id : undefined,
  };
}

/** How many leads sit in each queue, for the filter tabs. */
export async function countLeads(
  kind: TLeadKindFilter = "ALL",
  now: Date = new Date(),
) {
  const [row] = await db.$queryRaw<
    { toCall: number; callLater: number; booked: number; closed: number; all: number }[]
  >`
    ${leadsCte(now)}
    SELECT
      count(*) FILTER (WHERE ${filterSql("TO_CALL", now)})::int    AS "toCall",
      count(*) FILTER (WHERE ${filterSql("CALL_LATER", now)})::int AS "callLater",
      count(*) FILTER (WHERE ${filterSql("BOOKED", now)})::int     AS booked,
      count(*) FILTER (WHERE ${filterSql("CLOSED", now)})::int     AS closed,
      count(*)::int                                                AS "all"
    FROM lead
    WHERE ${kindSql(kind)}`;

  return {
    TO_CALL: row?.toCall ?? 0,
    CALL_LATER: row?.callLater ?? 0,
    BOOKED: row?.booked ?? 0,
    CLOSED: row?.closed ?? 0,
    ALL: row?.all ?? 0,
  } satisfies Record<TLeadFilter, number>;
}
