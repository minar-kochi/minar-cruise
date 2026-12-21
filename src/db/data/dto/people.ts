import "server-only";
import { db } from "@/db";
import { istDayKeyOf, monthOfKey } from "@/lib/datetime";
import { $Enums } from "@prisma/client";

/**
 * Everyone who ever booked or tried to book, one row per PERSON (Admin > Customers).
 *
 * ## Why a person is computed, not stored
 *
 * A `User` row is minted per checkout ATTEMPT, never looked up — production has
 * 5,122 of them for roughly 2,900 people. A person here is every User that
 * shares a phone number (last ten digits, so "+91 98…" and "98…" agree) or an
 * email, transitively: A and B share a phone, B and C share an email, so A, B
 * and C are one person even though A and C share nothing.
 *
 * It is derived on every read (union-find over a few thousand rows, a few
 * milliseconds) rather than written to a table, so there is nothing to keep in
 * step and nothing to migrate if the rule changes.
 *
 * ## Identifiers too shared to trust
 *
 * Staff key phone bookings with whatever is at hand — the office number, a
 * placeholder email — and merging on those would fold dozens of strangers into
 * one "person". An identifier seen with more than SHARED_LIMIT different
 * counterparts (an email with more than 3 different phones, or the reverse) is
 * treated as shared and never used to join records.
 *
 * ## When a record was created
 *
 * `User` has no createdAt, but its id is a cuid v1, whose characters 1-8 are the
 * creation time in base 36. That is how a 2025 drop-out can be dated.
 */

const SHARED_LIMIT = 3;
const DAY_MS = 86_400_000;

export const PEOPLE_SEGMENTS = [
  "ALL",
  "DROPPED",
  "SAILED",
  "REPEAT",
  "UPCOMING",
] as const;
export type TPeopleSegment = (typeof PEOPLE_SEGMENTS)[number];

export const PEOPLE_SORTS = ["RECENT", "SPENT", "TRIPS", "PARTY"] as const;
export type TPeopleSort = (typeof PEOPLE_SORTS)[number];

export type TPeopleFilters = {
  q?: string | null;
  segment?: TPeopleSegment;
  /** Did anything (an attempt or a booking) in the last N days. */
  activeWithinDays?: number | null;
  /** Has done nothing for at least N days. */
  inactiveForDays?: number | null;
  lastSailed?: "WITHIN_6M" | "6_TO_12M" | "OVER_1Y" | null;
  categories?: $Enums.PACKAGE_CATEGORY[] | null;
  /**
   * Sailed on any of these packages. When set it decides the match on its own:
   * the cruise-type filter only narrowed which packages could be picked, so
   * applying both would demand people who took a package AND a different type.
   */
  packageIds?: string[] | null;
  group?: "COUPLE" | "FAMILY" | "GROUP" | null;
  /** 1-12: sailed in this month of any year (anniversaries). */
  sailMonth?: number | null;
  callableOnly?: boolean;
  hideOnCallList?: boolean;
};

export type TPerson = {
  /** The person's oldest User id. Stable while their records stay joined. */
  key: string;
  userIds: string[];
  name: string;
  phones: string[];
  emails: string[];
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
  /** Distinct IST days with a CONFIRMED sailing that has already left. */
  trips: number;
  bookings: number;
  guests: number;
  /** Rupees, as Payments stores them. */
  spent: number;
  firstSailedAt: Date | null;
  lastSailedAt: Date | null;
  nextSailAt: Date | null;
  categories: $Enums.PACKAGE_CATEGORY[];
  /** Packages of their CONFIRMED bookings, past or upcoming. */
  packages: { id: string; title: string; category: $Enums.PACKAGE_CATEGORY }[];
  maxParty: number;
  hasChildren: boolean;
  /** IST months (1-12) of past sailings. */
  sailMonths: number[];
  /** Abandoned checkouts since the booking-first checkout (Admin > Leads). */
  abandonedCheckouts: number;
  /** Old-checkout attempts that left a User row and nothing else. */
  bareAttempts: number;
  segment: Exclude<TPeopleSegment, "ALL" | "SAILED"> | "SAILED";
  /** Already in the Leads queue and not finished with. */
  onCallList: boolean;
  /** Precomputed once per load so a search does not re-normalise 3,000 people. */
  searchText: string;
  phoneDigits: string;
  hasPhone: boolean;
};

const OPEN_LEAD = (s: $Enums.LEAD_STATUS | null) =>
  s === null || s === "UNREACHABLE" || s === "CONTACTED";

function cuidTime(id: string): Date | null {
  if (!/^c[a-z0-9]{24}$/.test(id)) return null;
  const ms = parseInt(id.slice(1, 9), 36);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
}

const phoneKey = (c: string | null) => {
  const d = (c ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? d : null;
};
const emailKey = (e: string | null) => {
  const v = (e ?? "").trim().toLowerCase();
  return v.includes("@") ? v : null;
};

const maxDate = (a: Date | null, b: Date | null) =>
  !a ? b : !b ? a : a > b ? a : b;
const minDate = (a: Date | null, b: Date | null) =>
  !a ? b : !b ? a : a < b ? a : b;

/**
 * How long a computed set of people is reused. Building it is three full-table
 * reads plus the union-find, and Admin > Customers asks for it on every search,
 * tab, page and profile. Our own writes (call list, call outcomes) invalidate it
 * at once; a booking paid elsewhere shows up within this window. Off under
 * vitest, where every test writes rows and reads them straight back.
 */
const PEOPLE_TTL_MS = process.env.VITEST ? 0 : 30_000;

let cached: { at: number; people: Promise<TPerson[]> } | null = null;

/** The cached set; concurrent callers share one load. */
export function getPeople(): Promise<TPerson[]> {
  const t = Date.now();
  if (!cached || t - cached.at >= PEOPLE_TTL_MS) {
    const people = loadPeople(new Date(t));
    cached = { at: t, people };
    // A failed load must not be served for the rest of the window.
    people.catch(() => {
      if (cached?.people === people) cached = null;
    });
  }
  return cached.people;
}

/** Call after any write that changes who is on the call list. */
export function invalidatePeople() {
  cached = null;
}

/** Every person, computed from scratch. Prefer `getPeople`. */
export async function loadPeople(now: Date = new Date()): Promise<TPerson[]> {
  const [users, bookings, entries] = await Promise.all([
    db.user.findMany({ select: { id: true, name: true, email: true, contact: true } }),
    db.booking.findMany({
      // ADMIN_HOLD rows are capacity block-outs, not customers.
      where: { status: { not: "ADMIN_HOLD" } },
      select: {
        id: true,
        userId: true,
        status: true,
        holdExpiresAt: true,
        createdAt: true,
        numOfAdults: true,
        numOfChildren: true,
        numOfBaby: true,
        leadStatus: true,
        payment: { select: { totalAmount: true } },
        schedule: {
          select: {
            startsAt: true,
            Package: { select: { id: true, title: true, packageCategory: true } },
          },
        },
      },
    }),
    db.callListEntry.findMany({ select: { userId: true, leadStatus: true } }),
  ]);

  // ---- which identifiers are safe to join on
  const phoneToEmails = new Map<string, Set<string>>();
  const emailToPhones = new Map<string, Set<string>>();
  for (const u of users) {
    const p = phoneKey(u.contact);
    const e = emailKey(u.email);
    if (p && e) {
      (phoneToEmails.get(p) ?? phoneToEmails.set(p, new Set()).get(p)!).add(e);
      (emailToPhones.get(e) ?? emailToPhones.set(e, new Set()).get(e)!).add(p);
    }
  }
  const usablePhone = (p: string | null) =>
    p && (phoneToEmails.get(p)?.size ?? 0) <= SHARED_LIMIT ? p : null;
  const usableEmail = (e: string | null) =>
    e && (emailToPhones.get(e)?.size ?? 0) <= SHARED_LIMIT ? e : null;

  // ---- union-find over user ids
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r)! !== r) r = parent.get(r)!;
    let c = x;
    while (c !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  // The smaller id wins, so the root is the oldest record (cuid v1 sorts by time).
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  };
  for (const u of users) parent.set(u.id, u.id);
  const firstByKey = new Map<string, string>();
  for (const u of users) {
    for (const k of [usablePhone(phoneKey(u.contact)), usableEmail(emailKey(u.email))]) {
      if (!k) continue;
      const seen = firstByKey.get(k);
      if (seen) union(seen, u.id);
      else firstByKey.set(k, u.id);
    }
  }

  // ---- aggregate
  const bookingsByUser = new Map<string, typeof bookings>();
  for (const b of bookings) {
    (bookingsByUser.get(b.userId) ?? bookingsByUser.set(b.userId, []).get(b.userId)!).push(b);
  }
  const openEntryUsers = new Set(
    entries.filter((e) => OPEN_LEAD(e.leadStatus)).map((e) => e.userId),
  );

  type Acc = TPerson & { _pkgs: Map<string, { title: string; category: $Enums.PACKAGE_CATEGORY }>; _days: Set<string>; _cats: Set<$Enums.PACKAGE_CATEGORY>; _months: Set<number>; _latestUserAt: number; _openCheckoutAt: Date | null; _lastConfirmedCreatedAt: Date | null };
  const people = new Map<string, Acc>();

  for (const u of users) {
    const root = find(u.id);
    let p = people.get(root);
    if (!p) {
      p = {
        key: root, userIds: [], name: u.name, phones: [], emails: [],
        firstSeenAt: null, lastSeenAt: null, trips: 0, bookings: 0, guests: 0, spent: 0,
        firstSailedAt: null, lastSailedAt: null, nextSailAt: null, categories: [], packages: [],
        maxParty: 0, hasChildren: false, sailMonths: [], abandonedCheckouts: 0,
        bareAttempts: 0, segment: "DROPPED", onCallList: false,
        searchText: "", phoneDigits: "", hasPhone: false,
        _pkgs: new Map(), _days: new Set(), _cats: new Set(), _months: new Set(), _latestUserAt: -1,
        _openCheckoutAt: null, _lastConfirmedCreatedAt: null,
      };
      people.set(root, p);
    }
    p.userIds.push(u.id);
    const at = cuidTime(u.id);
    if ((at?.getTime() ?? 0) >= p._latestUserAt) {
      // The newest record's name is the one they gave most recently.
      p._latestUserAt = at?.getTime() ?? 0;
      p.name = u.name;
    }
    p.firstSeenAt = minDate(p.firstSeenAt, at);
    p.lastSeenAt = maxDate(p.lastSeenAt, at);
    if (u.contact?.trim() && !p.phones.some((x) => phoneKey(x) === phoneKey(u.contact) && phoneKey(x)))
      p.phones.push(u.contact.trim());
    if (u.email?.trim() && !p.emails.some((x) => emailKey(x) === emailKey(u.email)))
      p.emails.push(u.email.trim());
    if (openEntryUsers.has(u.id)) p.onCallList = true;

    const own = bookingsByUser.get(u.id) ?? [];
    if (own.length === 0) p.bareAttempts += 1;

    for (const b of own) {
      p.firstSeenAt = minDate(p.firstSeenAt, b.createdAt);
      p.lastSeenAt = maxDate(p.lastSeenAt, b.createdAt);
      const party = b.numOfAdults + b.numOfChildren + b.numOfBaby;
      if (b.status === "CONFIRMED") {
        const starts = b.schedule.startsAt;
        p.bookings += 1;
        p.guests += party;
        p.spent += b.payment?.totalAmount ?? 0;
        p.maxParty = Math.max(p.maxParty, party);
        if (b.numOfChildren > 0) p.hasChildren = true;
        const pkg = b.schedule.Package;
        if (pkg) {
          p._cats.add(pkg.packageCategory);
          p._pkgs.set(pkg.id, { title: pkg.title, category: pkg.packageCategory });
        }
        p._lastConfirmedCreatedAt = maxDate(p._lastConfirmedCreatedAt, b.createdAt);
        if (starts && starts <= now) {
          const day = istDayKeyOf(starts);
          p._days.add(day);
          p._months.add(monthOfKey(day));
          p.firstSailedAt = minDate(p.firstSailedAt, starts);
          p.lastSailedAt = maxDate(p.lastSailedAt, starts);
        } else if (starts) {
          p.nextSailAt = minDate(p.nextSailAt, starts);
        }
      } else if (
        b.status === "EXPIRED" ||
        (b.status === "RESERVED" && b.holdExpiresAt && b.holdExpiresAt <= now)
      ) {
        p.abandonedCheckouts += 1;
        if (OPEN_LEAD(b.leadStatus)) p._openCheckoutAt = maxDate(p._openCheckoutAt, b.createdAt);
      }
    }
  }

  return Array.from(people.values()).map((p) => {
    // An abandoned checkout is still being worked unless they paid after it.
    const openCheckout =
      p._openCheckoutAt !== null &&
      !(p._lastConfirmedCreatedAt && p._lastConfirmedCreatedAt >= p._openCheckoutAt);
    const trips = p._days.size;
    const { _pkgs, _days, _cats, _months, _latestUserAt, _openCheckoutAt, _lastConfirmedCreatedAt, ...rest } = p;
    return {
      ...rest,
      trips,
      categories: Array.from(_cats).sort(),
      packages: Array.from(_pkgs, ([id, k]) => ({ id, ...k })).sort((a, b) =>
        a.title.localeCompare(b.title),
      ),
      sailMonths: Array.from(_months).sort((a, b) => a - b),
      onCallList: p.onCallList || openCheckout,
      searchText: [p.name, ...p.emails].join(" ").toLowerCase(),
      phoneDigits: p.phones.map((ph) => ph.replace(/\D/g, "")).join(" "),
      hasPhone: p.phones.some((ph) => phoneKey(ph) !== null),
      segment: p.nextSailAt ? "UPCOMING" : trips >= 2 ? "REPEAT" : trips === 1 ? "SAILED" : "DROPPED",
    };
  });
}

function inSegment(p: TPerson, s: TPeopleSegment) {
  switch (s) {
    case "ALL":
      return true;
    case "DROPPED":
      return p.trips === 0 && !p.nextSailAt;
    case "SAILED":
      return p.trips >= 1;
    case "REPEAT":
      return p.trips >= 2;
    case "UPCOMING":
      return p.nextSailAt !== null;
  }
}

/** Every filter except the segment, so the segment tabs can be counted. */
function matchesFilters(p: TPerson, f: TPeopleFilters, now: Date) {
  const q = f.q?.trim().toLowerCase();
  if (q) {
    const digits = q.replace(/\D/g, "");
    const hit =
      p.searchText.includes(q) || (digits.length >= 4 && p.phoneDigits.includes(digits));
    if (!hit) return false;
  }
  const t = now.getTime();
  if (f.activeWithinDays && (!p.lastSeenAt || p.lastSeenAt.getTime() < t - f.activeWithinDays * DAY_MS))
    return false;
  if (f.inactiveForDays && p.lastSeenAt && p.lastSeenAt.getTime() >= t - f.inactiveForDays * DAY_MS)
    return false;
  if (f.lastSailed) {
    if (!p.lastSailedAt) return false;
    const ago = t - p.lastSailedAt.getTime();
    if (f.lastSailed === "WITHIN_6M" && ago > 183 * DAY_MS) return false;
    if (f.lastSailed === "6_TO_12M" && (ago <= 183 * DAY_MS || ago > 365 * DAY_MS)) return false;
    if (f.lastSailed === "OVER_1Y" && ago <= 365 * DAY_MS) return false;
  }
  if (f.packageIds?.length) {
    if (!p.packages.some((k) => f.packageIds!.includes(k.id))) return false;
  } else if (f.categories?.length && !f.categories.some((c) => p.categories.includes(c))) {
    return false;
  }
  if (f.group === "COUPLE" && p.maxParty !== 2) return false;
  if (f.group === "FAMILY" && !p.hasChildren) return false;
  if (f.group === "GROUP" && p.maxParty < 10) return false;
  if (f.sailMonth && !p.sailMonths.includes(f.sailMonth)) return false;
  if (f.callableOnly && !p.hasPhone) return false;
  if (f.hideOnCallList && p.onCallList) return false;
  return true;
}

const SORTERS: Record<TPeopleSort, (a: TPerson, b: TPerson) => number> = {
  RECENT: (a, b) => (b.lastSeenAt?.getTime() ?? 0) - (a.lastSeenAt?.getTime() ?? 0),
  SPENT: (a, b) => b.spent - a.spent,
  TRIPS: (a, b) => b.trips - a.trips || b.bookings - a.bookings,
  PARTY: (a, b) => b.maxParty - a.maxParty,
};

export function filterPeople(
  people: TPerson[],
  f: TPeopleFilters,
  sort: TPeopleSort = "RECENT",
  now: Date = new Date(),
) {
  const base = people.filter((p) => matchesFilters(p, f, now));
  const counts = Object.fromEntries(
    PEOPLE_SEGMENTS.map((s) => [s, base.filter((p) => inSegment(p, s)).length]),
  ) as Record<TPeopleSegment, number>;
  const rows = base
    .filter((p) => inSegment(p, f.segment ?? "ALL"))
    // Ties broken by key, so paging is stable.
    .sort((a, b) => SORTERS[sort](a, b) || (a.key < b.key ? -1 : 1));
  return { rows, counts };
}

/**
 * One page. Offset paging is honest here: the whole set is computed in memory
 * per request, and the key tie-break makes the order total.
 */
export async function listPeople({
  filters,
  sort = "RECENT",
  cursor,
  limit = 25,
  now = new Date(),
}: {
  filters: TPeopleFilters;
  sort?: TPeopleSort;
  cursor?: number | null;
  limit?: number;
  now?: Date;
}) {
  const { rows, counts } = filterPeople(await getPeople(), filters, sort, now);
  const from = cursor ?? 0;
  return {
    // Only what a row shows: a merged person can carry a hundred record ids.
    items: rows.slice(from, from + limit).map(toListRow),
    nextCursor: from + limit < rows.length ? from + limit : undefined,
    total: rows.length,
    counts,
  };
}

/**
 * Every package anyone has booked, with how many people took it — the
 * Package filter's options, most popular first.
 */
export async function peoplePackages() {
  const counts = new Map<
    string,
    { id: string; title: string; category: $Enums.PACKAGE_CATEGORY; people: number }
  >();
  for (const p of await getPeople()) {
    for (const k of p.packages) {
      const c = counts.get(k.id) ?? counts.set(k.id, { ...k, people: 0 }).get(k.id)!;
      c.people += 1;
    }
  }
  return Array.from(counts.values()).sort((a, b) => b.people - a.people);
}

function toListRow(p: TPerson) {
  return {
    key: p.key,
    name: p.name,
    phone: p.phones[0] ?? null,
    email: p.emails[0] ?? null,
    otherContacts: Math.max(0, p.phones.length - 1) + Math.max(0, p.emails.length - 1),
    hasPhone: p.hasPhone,
    trips: p.trips,
    lastSailedAt: p.lastSailedAt,
    nextSailAt: p.nextSailAt,
    categories: p.categories,
    packages: p.packages.map((k) => k.title),
    spent: p.spent,
    lastSeenAt: p.lastSeenAt,
    unpaidAttempts: p.abandonedCheckouts + p.bareAttempts,
    segment: p.segment,
    onCallList: p.onCallList,
  };
}
export type TPersonRow = ReturnType<typeof toListRow>;

/** One person with every booking and call-list entry behind them. */
export async function getPerson(key: string) {
  const found = (await getPeople()).find((p) => p.key === key);
  if (!found) return null;
  const { searchText: _s, phoneDigits: _d, ...person } = found;
  if (!person) return null;
  const [bookings, entries] = await Promise.all([
    db.booking.findMany({
      where: { userId: { in: person.userIds }, status: { not: "ADMIN_HOLD" } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        status: true,
        holdExpiresAt: true,
        createdAt: true,
        numOfAdults: true,
        numOfChildren: true,
        numOfBaby: true,
        leadStatus: true,
        leadNote: true,
        followUpAt: true,
        callAttempts: true,
        payment: { select: { totalAmount: true } },
        schedule: {
          select: { id: true, startsAt: true, endsAt: true, Package: { select: { title: true } } },
        },
      },
    }),
    db.callListEntry.findMany({
      where: { userId: { in: person.userIds } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  return { person, bookings, entries };
}
