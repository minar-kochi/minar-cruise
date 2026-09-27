-- 000_audit.sql — read-only gates for the slot-decoupling migration.
--
-- Nothing here writes. Run it against any target (prod copy, dev, minar_test)
-- BEFORE 001_expand.sql, and read every section. Sections marked **GATE** must
-- come back 0 or the migration will either fail loudly or lose data.
--
--   docker exec -i minar-postgres psql -U myuser -d prodcopy -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-decouple-slots/000_audit.sql
--
--
-- ## What this migration removes, and why the audit matters
--
-- `@@unique([day, schedulePackage])` allows one Schedule per (IST day, slot),
-- and there are five slots. That is the whole reason a second early-morning
-- departure cannot be created. Identity moves to the time window, which
-- `Schedule.startsAt/endsAt` already carries and
-- `Schedule_no_overlapping_sailings` already polices.
--
-- The only genuinely lossy step is translating the BLOCKED rows. They are slot
-- markers with NULL instants, and once slots are gone a slot marker means
-- nothing. Section 3 derives their replacement; sections 4-5 prove the
-- replacement is safe. Read section 2 first — it is what makes section 3 make
-- sense.

\echo ''
\echo '################ 0. PRECONDITIONS ################'
\echo '-- This migration builds on 2026-08-tz and 2026-08-schedule-overlap.'
\echo '-- Expect: 3 Schedule CHECKs, the EXCLUDE constraint, and startsAt/endsAt present.'

SELECT
  to_regclass('public."Schedule"')                                    IS NOT NULL AS has_schedule,
  (SELECT count(*) FROM information_schema.columns
    WHERE table_name = 'Schedule' AND column_name IN ('startsAt','endsAt')) = 2 AS has_instants,
  (SELECT count(*) FROM information_schema.columns
    WHERE table_name = 'Schedule' AND column_name IN ('fromTime','toTime')) = 0 AS legacy_cols_dropped,
  EXISTS (SELECT 1 FROM pg_constraint
           WHERE conrelid = '"Schedule"'::regclass
             AND conname  = 'Schedule_no_overlapping_sailings')          AS has_exclude,
  EXISTS (SELECT 1 FROM pg_constraint
           WHERE conrelid = '"Schedule"'::regclass
             AND conname  = 'Schedule_day_matches_startsAt')             AS has_day_check;

\echo ''
\echo '-- Postgres version. Section 3 uses range_agg + multirange difference,'
\echo '-- both core since PG14. No extension is required (and none is used).'
SELECT current_setting('server_version') AS server_version;

\echo ''
\echo '################ 1. INVENTORY ################'
\echo '-- Expect (prod, 2026-08): AVAILABLE 495 / BLOCKED 229 / EXCLUSIVE 23.'
\echo '-- Every BLOCKED row should have no instants and no package; every other'
\echo '-- row the reverse. That split is what Schedule_instants_present enforces.'

SELECT "scheduleStatus"::text                              AS status,
       count(*)                                            AS rows,
       count("startsAt")                                   AS with_instants,
       count(*) FILTER (WHERE "packageId" IS NULL)         AS null_package
FROM "Schedule"
GROUP BY 1
ORDER BY 2 DESC;

\echo ''
\echo '-- Slot usage. All five values are live in production, so none can simply'
\echo '-- be dropped without a translation.'
SELECT "schedulePackage"::text AS slot,
       count(*)                AS total,
       count(*) FILTER (WHERE "scheduleStatus" =  'BLOCKED') AS blocked,
       count(*) FILTER (WHERE "scheduleStatus" <> 'BLOCKED') AS live
FROM "Schedule"
GROUP BY 1
ORDER BY 2 DESC;

\echo ''
\echo '################ 2. WHAT A BLOCKED ROW ACTUALLY MEANT ################'
\echo ''
\echo '-- Each slot maps to the union of every package in the matching category:'
\echo '-- earliest departure to latest return, in IST minutes from midnight.'
\echo '-- Derived from live Package rows rather than hardcoded, so it self-adjusts'
\echo '-- if departures are edited before this migration runs.'

SELECT "packageCategory"::text                                   AS category,
       count(*)                                                  AS packages,
       min("startMinutesIst")                                    AS window_start_min,
       max("startMinutesIst" + duration)                         AS window_end_min,
       to_char((min("startMinutesIst")      || ' min')::interval, 'HH24:MI') AS window_start_ist,
       to_char((max("startMinutesIst"+duration) || ' min')::interval, 'HH24:MI') AS window_end_ist,
       string_agg(title, ' | ' ORDER BY "startMinutesIst")        AS members
FROM "Package"
GROUP BY 1
ORDER BY 3;

\echo ''
\echo '-- **GATE** Blocked rows whose slot has no matching package category.'
\echo '-- MUST BE 0. The backfill joins slot -> category to find its window; an'
\echo '-- unmatched row would be silently dropped instead of translated.'
SELECT count(*) AS blocked_rows_with_no_category
FROM "Schedule" s
WHERE s."scheduleStatus" = 'BLOCKED'
  AND NOT EXISTS (SELECT 1 FROM "Package" p
                   WHERE p."packageCategory"::text = s."schedulePackage"::text);

\echo ''
\echo '-- THE FINDING that shaped the backfill rule.'
\echo '--'
\echo '-- Naively, a BLOCKED (day, SUNSET) row becomes "the boat is unavailable'
\echo '-- 17:30-19:30". Below is how often that would collide with a sailing that'
\echo '-- was actually running. On production: 82 of 229 rows, 36%.'
\echo '--'
\echo '-- Every collision is evening slots sharing the same water. A blocked'
\echo '-- SUNSET never meant the boat was idle - a DINNER cruise ran alongside it.'
\echo '-- It meant "do not let anyone open a sunset booking that day": per-slot'
\echo '-- booking suppression against an implicit slot grid, not a boat closure.'
\echo '--'
\echo '-- Which is why section 3 SUBTRACTS live sailings rather than refusing.'

WITH category_window AS (
  SELECT "packageCategory"::text AS slot,
         min("startMinutesIst")             AS s,
         max("startMinutesIst" + duration)  AS e
  FROM "Package" GROUP BY 1
),
closure AS (
  SELECT b.id, b.day, b."schedulePackage"::text AS slot,
         tstzrange((b.day + (w.s || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   (b.day + (w.e || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   '[)') AS r
  FROM "Schedule" b
  JOIN category_window w ON w.slot = b."schedulePackage"::text
  WHERE b."scheduleStatus" = 'BLOCKED'
)
SELECT c.slot                     AS blocked_slot,
       s."schedulePackage"::text  AS live_slot,
       p.title                    AS live_package,
       count(*)                   AS colliding_pairs
FROM closure c
JOIN "Schedule" s
  ON  s."scheduleStatus" <> 'BLOCKED'
  AND s."startsAt" IS NOT NULL
  AND c.r && tstzrange(s."startsAt", s."endsAt", '[)')
LEFT JOIN "Package" p ON p.id = s."packageId"
GROUP BY 1, 2, 3
ORDER BY 4 DESC;

\echo ''
\echo '################ 3. THE REPLACEMENT CLOSURES ################'
\echo '-- Per day: union the closed windows, subtract the windows occupied by'
\echo '-- live sailings, emit the remainder. A sailing already on the water makes'
\echo '-- a closure over it redundant, because the widened EXCLUDE constraint'
\echo '-- alone stops anything overlapping that sailing.'
\echo '--'
\echo '-- range_agg merges touching/overlapping windows automatically, so the'
\echo '-- output is disjoint by construction. Live sailings are aggregated across'
\echo '-- ALL days, not per-day, so a sailing that crosses midnight still clears'
\echo '-- the closure it runs into on the following date.'
\echo '--'
\echo '-- Production expectation: 229 rows / 112 days -> 125 rows / 73 days.'

WITH category_window AS (
  SELECT "packageCategory"::text AS slot,
         min("startMinutesIst")            AS s,
         max("startMinutesIst" + duration) AS e
  FROM "Package" GROUP BY 1
),
closure AS (
  SELECT b.day,
         tstzrange((b.day + (w.s || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   (b.day + (w.e || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   '[)') AS r
  FROM "Schedule" b
  JOIN category_window w ON w.slot = b."schedulePackage"::text
  WHERE b."scheduleStatus" = 'BLOCKED'
),
closed_by_day AS (SELECT day, range_agg(r) AS mr FROM closure GROUP BY day),
occupied AS (
  SELECT range_agg(tstzrange("startsAt", "endsAt", '[)')) AS mr
  FROM "Schedule"
  WHERE "scheduleStatus" <> 'BLOCKED' AND "startsAt" IS NOT NULL
),
residual AS (
  SELECT c.day,
         unnest(CASE WHEN o.mr IS NULL THEN c.mr ELSE c.mr - o.mr END) AS r
  FROM closed_by_day c CROSS JOIN occupied o
)
SELECT count(*)                                                        AS closure_rows_emitted,
       count(DISTINCT day)                                             AS days_with_closures,
       count(*) FILTER (WHERE upper(r) - lower(r) = interval '24 hours') AS whole_day_closures,
       min(upper(r) - lower(r))                                        AS shortest,
       max(upper(r) - lower(r))                                        AS longest
FROM residual;

\echo ''
\echo '################ 4. **GATE** INVARIANTS ON THE REPLACEMENT ################'
\echo '-- ALL FIVE MUST BE 0. These are exactly the constraints the new rows have'
\echo '-- to live under once 005_contract.sql widens the EXCLUDE, so a non-zero'
\echo '-- here is a migration that will abort halfway.'

WITH category_window AS (
  SELECT "packageCategory"::text AS slot,
         min("startMinutesIst")            AS s,
         max("startMinutesIst" + duration) AS e
  FROM "Package" GROUP BY 1
),
closure AS (
  SELECT b.day,
         tstzrange((b.day + (w.s || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   (b.day + (w.e || ' min')::interval) AT TIME ZONE 'Asia/Kolkata',
                   '[)') AS r
  FROM "Schedule" b
  JOIN category_window w ON w.slot = b."schedulePackage"::text
  WHERE b."scheduleStatus" = 'BLOCKED'
),
closed_by_day AS (SELECT day, range_agg(r) AS mr FROM closure GROUP BY day),
occupied AS (
  SELECT range_agg(tstzrange("startsAt", "endsAt", '[)')) AS mr
  FROM "Schedule"
  WHERE "scheduleStatus" <> 'BLOCKED' AND "startsAt" IS NOT NULL
),
residual AS (
  SELECT c.day,
         unnest(CASE WHEN o.mr IS NULL THEN c.mr ELSE c.mr - o.mr END) AS r
  FROM closed_by_day c CROSS JOIN occupied o
)
SELECT
  -- The widened EXCLUDE forbids closures overlapping each other, too.
  (SELECT count(*) FROM residual a JOIN residual b
     ON (a.day, a.r) <> (b.day, b.r) AND a.r && b.r)                   AS closure_vs_closure_overlap,
  -- The whole point of the subtraction. If this is non-zero the rule is wrong.
  (SELECT count(*) FROM residual a JOIN "Schedule" s
     ON s."scheduleStatus" <> 'BLOCKED' AND s."startsAt" IS NOT NULL
    AND a.r && tstzrange(s."startsAt", s."endsAt", '[)'))              AS closure_vs_sailing_overlap,
  -- Schedule_day_matches_startsAt. Windows live inside 09:00-22:00 IST, so a
  -- trimmed lower bound cannot fall onto a different IST date - but assert it.
  (SELECT count(*) FROM residual
    WHERE (lower(r) AT TIME ZONE 'Asia/Kolkata')::date <> day)         AS day_check_violation,
  -- Schedule_instants_ordered.
  (SELECT count(*) FROM residual WHERE upper(r) <= lower(r))           AS unordered_instants,
  -- MAX_SAILING_MINUTES in src/lib/helpers/scheduleOverlap.ts. Exceeding it
  -- makes findOverlappingSchedule's index scan start missing conflicts.
  (SELECT count(*) FROM residual
    WHERE upper(r) - lower(r) > interval '1440 min')                   AS exceeds_max_sailing;

\echo ''
\echo '################ 5. **GATE** SAFETY OF REPLACING THE BLOCKED ROWS ################'
\echo '-- The backfill DELETEs the old BLOCKED rows and INSERTs the residual set,'
\echo '-- because the mapping is many-to-many (229 -> 125), not a per-row rewrite.'
\echo '-- Booking.scheduleId is ON DELETE CASCADE, so a booking on a BLOCKED row'
\echo '-- would be destroyed silently. BOTH COUNTS MUST BE 0.'

SELECT
  (SELECT count(*) FROM "Booking" b JOIN "Schedule" s ON s.id = b."scheduleId"
    WHERE s."scheduleStatus" = 'BLOCKED')                     AS bookings_on_blocked_rows,
  (SELECT count(*) FROM "Booking" b
    LEFT JOIN "Schedule" s ON s.id = b."scheduleId"
    WHERE s.id IS NULL)                                       AS orphan_bookings,
  (SELECT count(*) FROM "Booking")                            AS total_bookings_to_preserve,
  (SELECT count(*) FROM "Schedule")                           AS total_schedules;

\echo ''
\echo '-- Same question for BookingLink, guarded: the table does not exist in'
\echo '-- production until feat/admin-controlled-packages ships.'
DO $$
DECLARE n bigint;
BEGIN
  IF to_regclass('public."BookingLink"') IS NULL THEN
    RAISE NOTICE 'BookingLink absent on this server - nothing to check.';
  ELSE
    SELECT count(*) INTO n
    FROM "BookingLink" l JOIN "Schedule" s ON s.id = l."scheduleId"
    WHERE s."scheduleStatus" = 'BLOCKED';
    RAISE NOTICE 'booking_links_on_blocked_rows = % (MUST BE 0)', n;
  END IF;
END $$;

\echo ''
\echo '################ 6. BOOKING STATUS BACKFILL ################'
\echo '-- `description` is NOT NULL free text that has been used as a status'
\echo '-- field. These rows are admin capacity block-outs written as fake'
\echo '-- bookings, and they carry real seat counts, so they must keep consuming'
\echo '-- capacity after the migration -> BOOKING_STATUS.ADMIN_HOLD.'
\echo '--'
\echo '-- The sentinels are misspelt several ways (CLOESD, C;LOSED, DUMMYH), so'
\echo '-- the classifier is NOT an allow-list of known words. It is'
\echo '-- "normalised description <> ONLINEPAYMENT". Review this list: everything'
\echo '-- shown here becomes ADMIN_HOLD, everything else becomes CONFIRMED.'

SELECT upper(regexp_replace(description, '[^A-Za-z]', '', 'g')) AS normalised,
       count(*)                                                 AS bookings,
       sum("numOfAdults" + "numOfChildren" + "numOfBaby")        AS seats_held,
       min("createdAt")::date                                    AS first_seen,
       max("createdAt")::date                                    AS last_seen
FROM "Booking"
WHERE upper(regexp_replace(description, '[^A-Za-z]', '', 'g')) <> 'ONLINEPAYMENT'
GROUP BY 1
ORDER BY 2 DESC;

\echo ''
SELECT count(*) FILTER (WHERE upper(regexp_replace(description,'[^A-Za-z]','','g')) =  'ONLINEPAYMENT') AS will_be_confirmed,
       count(*) FILTER (WHERE upper(regexp_replace(description,'[^A-Za-z]','','g')) <> 'ONLINEPAYMENT') AS will_be_admin_hold
FROM "Booking";

\echo ''
\echo '################ 7. **GATE** EXISTING OVERLAPS AMONG LIVE SAILINGS ################'
\echo '-- 005_contract.sql DROPs and re-ADDs the EXCLUDE with a wider WHERE, and'
\echo '-- an exclusion constraint is validated against existing rows on ADD - so'
\echo '-- any pair here makes the migration abort.'
\echo '--'
\echo '-- FINDING (production, audited 2026-08-27): there are 3 such pairs, ALL'
\echo '-- historical, 0 in the future. This is also why 2026-08-schedule-overlap/'
\echo '-- 001 has never been applied to production - it would have failed the same'
\echo '-- way. It built cleanly on dev and minar_test because seeded data is clean.'
\echo '--'
\echo '-- The split below is the decision input: overlaps in the past are a record'
\echo '-- of what happened (two of the three pairs have real bookings on BOTH'
\echo '-- rows), while overlaps in the future are an operational problem.'

SELECT count(*)                                                        AS overlapping_live_pairs,
       count(*) FILTER (WHERE a."startsAt" <  CURRENT_DATE)            AS historical_pairs,
       count(*) FILTER (WHERE a."startsAt" >= CURRENT_DATE)            AS future_pairs
FROM "Schedule" a JOIN "Schedule" b
  ON a.id < b.id
 AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)')
WHERE a."scheduleStatus" <> 'BLOCKED' AND b."scheduleStatus" <> 'BLOCKED'
  AND a."startsAt" IS NOT NULL AND b."startsAt" IS NOT NULL;

\echo ''
\echo '-- Each offending pair, with booking counts. A row with 0 bookings can'
\echo '-- yield; a pair where BOTH sides carry bookings is a business question,'
\echo '-- not a data-cleanup one, and must not be resolved by guessing.'
SELECT a.day,
       pa.title AS package_a, (a."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS a_from,
                              (a."endsAt"   AT TIME ZONE 'Asia/Kolkata')::time AS a_to,
       (SELECT count(*) FROM "Booking" WHERE "scheduleId" = a.id)              AS a_bookings,
       pb.title AS package_b, (b."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS b_from,
                              (b."endsAt"   AT TIME ZONE 'Asia/Kolkata')::time AS b_to,
       (SELECT count(*) FROM "Booking" WHERE "scheduleId" = b.id)              AS b_bookings
FROM "Schedule" a JOIN "Schedule" b
  ON a.id < b.id
 AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)')
LEFT JOIN "Package" pa ON pa.id = a."packageId"
LEFT JOIN "Package" pb ON pb.id = b."packageId"
WHERE a."scheduleStatus" <> 'BLOCKED' AND b."scheduleStatus" <> 'BLOCKED'
  AND a."startsAt" IS NOT NULL AND b."startsAt" IS NOT NULL
ORDER BY a.day;

\echo ''
\echo '-- Days already carrying more than one sailing for the SAME package.'
\echo '-- NOT zero (5 on production): @@unique([day, schedulePackage]) only stops'
\echo '-- a package holding the same SLOT twice, so one package could always hold'
\echo '-- two different slots on a day. That is why resolveSailingForBooking'
\echo '-- needs its orderBy today - findFirst already has multiple candidates.'
\echo '-- Kept as a before/after marker for the feature this migration enables.'
SELECT count(*) AS packages_with_multiple_sailings_in_a_day
FROM (SELECT day, "packageId" FROM "Schedule"
       WHERE "packageId" IS NOT NULL AND "scheduleStatus" <> 'BLOCKED'
       GROUP BY 1, 2 HAVING count(*) > 1) t;

\echo ''
\echo '=== AUDIT COMPLETE ==='
\echo 'Proceed only if: section 0 all true, section 2 gate = 0, section 4 all 0,'
\echo 'section 5 first two = 0, section 7 first = 0, and section 6 reviewed by a human.'
