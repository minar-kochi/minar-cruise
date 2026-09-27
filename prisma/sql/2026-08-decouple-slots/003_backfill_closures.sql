-- 003_backfill_closures.sql — turn slot markers into closure windows.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-decouple-slots/003_backfill_closures.sql
--
-- Reversible only from the dump. Run 000_audit.sql first; sections 4 and 5 must
-- be all zeroes.
--
--
-- ## What a BLOCKED row meant, and why the obvious translation is wrong
--
-- A BLOCKED row is `(day, slot)` with NULL instants: "this slot is shut on this
-- day". Once the slot enum is gone that sentence has no referent, so it has to
-- become a statement about TIME.
--
-- The obvious rule — "BLOCKED (day, SUNSET) becomes the boat is unavailable
-- 17:30-19:30" — was measured against production and collides with a live
-- sailing on 82 of 229 rows (36%). Every collision is evening slots sharing the
-- same water: a blocked SUNSET alongside a running "Sunset with Dinner cruise",
-- a blocked DINNER alongside a running "Sunset cruise".
--
-- That is not bad data. It shows the row never meant the boat was idle. It meant
-- "do not let anyone open a sunset booking that day" — per-slot booking
-- SUPPRESSION against an implicit five-slot grid, not a boat closure. The grid
-- is what this migration deletes.
--
--
-- ## The rule
--
-- Per day: union the closed windows, SUBTRACT the windows occupied by live
-- sailings, and emit closure rows for the remainder.
--
-- Subtracting is safe because a sailing already on the water makes a closure
-- over it redundant: after 006_contract.sql the EXCLUDE constraint alone stops
-- anything overlapping that sailing. So the remainder is exactly the water that
-- was shut AND is not already spoken for.
--
-- Closures only ever shrink against real sailings, never against nothing, so no
-- slot that was shut silently reopens.
--
-- Measured on the 2026-08-16 production copy: 229 rows / 112 days -> 125 rows /
-- 73 days. 39 days were entirely redundant. Shortest 30 min, longest 6 h.
--
--
-- ## Why this is plain SQL and not TypeScript
--
-- The plan called for a TS script so it could share `deriveScheduleInstants`.
-- It does not need to. Nothing here derives a sailing from a package — it is
-- range algebra over instants that already exist, using `range_agg` and
-- multirange difference (core since PG14; this stack is PG16). No extension, no
-- user-defined function, nothing left behind in the database.
--
-- The one derived quantity is each category's window, and that is read from live
-- `Package` rows rather than hardcoded, so editing a departure before this runs
-- moves the closure with it.
--
--
-- ## Why DELETE + INSERT rather than UPDATE
--
-- The mapping is many-to-many (229 -> 125): windows merge across slots and
-- vanish where a sailing covers them. There is no per-row correspondence to
-- UPDATE. The DELETE is safe only because no booking and no booking link
-- references a BLOCKED row — asserted below rather than assumed, since
-- `Booking.scheduleId` is ON DELETE CASCADE and would take paid seats with it.

BEGIN;

-- ---------------------------------------------------------------- guards
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n
  FROM "Booking" b JOIN "Schedule" s ON s.id = b."scheduleId"
  WHERE s."scheduleStatus" = 'BLOCKED';
  IF n > 0 THEN
    RAISE EXCEPTION
      'REFUSING to rewrite closures: % booking(s) reference a BLOCKED schedule. Booking.scheduleId is ON DELETE CASCADE, so this would destroy them.', n;
  END IF;

  IF to_regclass('public."BookingLink"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM "BookingLink" l JOIN "Schedule" s ON s.id = l."scheduleId" WHERE s."scheduleStatus" = ''BLOCKED'''
      INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'REFUSING to rewrite closures: % booking link(s) reference a BLOCKED schedule.', n;
    END IF;
  END IF;

  SELECT count(*) INTO n
  FROM "Schedule" s
  WHERE s."scheduleStatus" = 'BLOCKED'
    AND NOT EXISTS (SELECT 1 FROM "Package" p
                     WHERE p."packageCategory"::text = s."schedulePackage"::text);
  IF n > 0 THEN
    RAISE EXCEPTION
      'REFUSING: % BLOCKED row(s) have a slot with no matching package category, so their window cannot be derived and they would be silently dropped.', n;
  END IF;
END $$;

-- ------------------------------------------------------------ the rewrite
CREATE TEMP TABLE _closures ON COMMIT DROP AS
WITH category_window AS (
  -- Earliest departure to latest return across every package in the category.
  SELECT "packageCategory"::text            AS slot,
         min("startMinutesIst")             AS s,
         max("startMinutesIst" + duration)  AS e
  FROM "Package"
  GROUP BY 1
),
closed AS (
  SELECT b.day,
         tstzrange((b.day + (w.s || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   (b.day + (w.e || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   '[)') AS r
  FROM "Schedule" b
  JOIN category_window w ON w.slot = b."schedulePackage"::text
  WHERE b."scheduleStatus" = 'BLOCKED'
),
-- range_agg merges touching and overlapping windows, so each day's multirange
-- is already disjoint and minimal.
closed_by_day AS (
  SELECT day, range_agg(r) AS mr FROM closed GROUP BY day
),
-- Aggregated across ALL days, not per day: a sailing that crosses midnight has
-- to clear the closure it runs into on the following date.
occupied AS (
  SELECT range_agg(tstzrange("startsAt", "endsAt", '[)')) AS mr
  FROM "Schedule"
  WHERE "scheduleStatus" <> 'BLOCKED' AND "startsAt" IS NOT NULL
)
SELECT c.day,
       lower(x.r) AS "startsAt",
       upper(x.r) AS "endsAt"
FROM closed_by_day c
CROSS JOIN occupied o
CROSS JOIN LATERAL unnest(CASE WHEN o.mr IS NULL THEN c.mr ELSE c.mr - o.mr END) AS x(r);

-- `day` must follow the INSTANT, not the row it came from: subtraction can trim
-- a window forward, and Schedule_day_matches_startsAt compares against startsAt.
-- (With windows inside 09:00-22:00 IST these agree today; deriving it keeps that
-- true if package times ever move.)
UPDATE _closures
   SET day = ("startsAt" AT TIME ZONE 'Asia/Kolkata')::date
 WHERE day <> ("startsAt" AT TIME ZONE 'Asia/Kolkata')::date;

-- THE CAP COMES OFF HERE, not in 006, because it is what physically blocks
-- this backfill: every closure below carries the same vestigial slot value, so
-- a day needing two closures collides on @@unique([day, schedulePackage]).
--
-- Safe to do early. Dropping a UNIQUE index can never invalidate an existing
-- row, and nothing in the application depends on it — resolveSailingForBooking
-- already carries an `orderBy` precisely BECAUSE one package could always hold
-- two slots in a day, so findFirst has never been able to assume uniqueness.
-- 006 repeats the drop with IF EXISTS so either order works.
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_day_schedulePackage_key";
DROP INDEX IF EXISTS "Schedule_day_schedulePackage_key";

DELETE FROM "Schedule" WHERE "scheduleStatus" = 'BLOCKED';

INSERT INTO "Schedule" (id, day, "startsAt", "endsAt", "packageId",
                        "schedulePackage", "scheduleStatus", "isTimeOverridden",
                        "createdAt", "updatedAt")
SELECT
  -- 25-char lowercase alnum, cuid-shaped so nothing downstream has to care that
  -- these rows were machine-made. gen_random_uuid() is pgcrypto-free on PG13+.
  'c' || substr(translate(gen_random_uuid()::text, '-', ''), 1, 24),
  day, "startsAt", "endsAt",
  NULL,                     -- a closure belongs to the boat, not to a package
  'CUSTOM',                 -- vestigial; dropped entirely by 006_contract.sql
  'BLOCKED',
  false,
  now(), now()
FROM _closures;

COMMIT;

\echo ''
\echo '=== Closures after backfill ==='
\echo '-- Production expectation: 125 rows across 73 days, none whole-day.'
SELECT count(*)                                                          AS closure_rows,
       count(DISTINCT day)                                               AS days,
       count(*) FILTER (WHERE "endsAt" - "startsAt" = interval '24 hours') AS whole_day,
       min("endsAt" - "startsAt")                                        AS shortest,
       max("endsAt" - "startsAt")                                        AS longest
FROM "Schedule" WHERE "scheduleStatus" = 'BLOCKED';

\echo ''
\echo '=== **GATE** must all be 0 ==='
SELECT
  (SELECT count(*) FROM "Schedule" WHERE "scheduleStatus" = 'BLOCKED' AND "startsAt" IS NULL)
    AS closures_without_instants,
  (SELECT count(*) FROM "Schedule" a JOIN "Schedule" b ON a.id < b.id
     AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)')
     WHERE a."scheduleStatus" = 'BLOCKED' AND b."scheduleStatus" = 'BLOCKED')
    AS closure_vs_closure_overlap,
  (SELECT count(*) FROM "Schedule" a JOIN "Schedule" b ON a.id <> b.id
     AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)')
     WHERE a."scheduleStatus" = 'BLOCKED' AND b."scheduleStatus" <> 'BLOCKED'
       AND b."startsAt" IS NOT NULL)
    AS closure_vs_sailing_overlap,
  (SELECT count(*) FROM "Schedule"
     WHERE "startsAt" IS NOT NULL AND ("startsAt" AT TIME ZONE 'Asia/Kolkata')::date <> day)
    AS day_check_violation;
