-- 005_verify.sql — the invariants. EVERY COUNT MUST BE 0.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-decouple-slots/005_verify.sql
--
-- Read-only. Run after 004 and before 006_contract.sql, which is the
-- irreversible step. Also usable afterwards as a standing production audit —
-- nothing here depends on `schedulePackage` still existing except section 2,
-- which self-skips once the column is gone.

\echo ''
\echo '################ 1. SCHEDULE SHAPE ################'
SELECT
  -- Schedule_instants_present, in its tightened form: EVERY row, closures too.
  (SELECT count(*) FROM "Schedule" WHERE "startsAt" IS NULL OR "endsAt" IS NULL)
    AS rows_missing_instants,
  -- Schedule_instants_ordered.
  (SELECT count(*) FROM "Schedule" WHERE "endsAt" <= "startsAt")
    AS unordered_instants,
  -- Schedule_day_matches_startsAt. The one that makes "shown one date, ticketed
  -- for another" structurally impossible.
  (SELECT count(*) FROM "Schedule"
    WHERE ("startsAt" AT TIME ZONE 'Asia/Kolkata')::date <> day)
    AS day_disagrees_with_startsAt,
  -- Schedule_closure_has_no_package. A closure belongs to the boat.
  (SELECT count(*) FROM "Schedule"
    WHERE "scheduleStatus" = 'BLOCKED' AND "packageId" IS NOT NULL)
    AS closures_with_a_package,
  -- A sailing without a package cannot be priced or booked.
  (SELECT count(*) FROM "Schedule"
    WHERE "scheduleStatus" <> 'BLOCKED' AND "packageId" IS NULL)
    AS sailings_without_a_package,
  -- MAX_SAILING_MINUTES (src/lib/helpers/scheduleOverlap.ts). Exceeding it makes
  -- findOverlappingSchedule's indexed scan start missing conflicts.
  (SELECT count(*) FROM "Schedule"
    WHERE "endsAt" - "startsAt" > interval '1440 min')
    AS exceeds_max_sailing;

\echo ''
\echo '################ 2. NO SLOT MARKERS LEFT ################'
\echo '-- Self-skips once 006_contract.sql has dropped the column.'
DO $$
DECLARE n bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'Schedule' AND column_name = 'schedulePackage') THEN
    RAISE NOTICE 'schedulePackage already dropped - section 2 not applicable.';
    RETURN;
  END IF;
  EXECUTE 'SELECT count(*) FROM "Schedule" WHERE "scheduleStatus" = ''BLOCKED'' AND "startsAt" IS NULL'
    INTO n;
  RAISE NOTICE 'slot-marker closures still carrying NULL instants = % (MUST BE 0)', n;
END $$;

\echo ''
\echo '################ 3. OVERLAP ################'
\echo '-- Sailings AND closures now share one rule: nothing may occupy the boat'
\echo '-- at the same time as anything else. 006 enforces this GLOBALLY - there'
\echo '-- is no grandfather cutoff, so there is nothing to report separately.'
SELECT
  count(*) AS overlapping_pairs_total
FROM "Schedule" a JOIN "Schedule" b
  ON a.id < b.id
 AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)')
WHERE a."startsAt" IS NOT NULL AND b."startsAt" IS NOT NULL;

\echo ''
\echo '-- `overlapping_pairs_total` MUST BE 0 or 006 will abort on ADD CONSTRAINT.'
\echo '-- The two historical pairs are handled upstream: 2026-05-03 is deleted by'
\echo '-- 002, and 2025-11-13 dissolves once the tz backfill is re-run after the'
\echo '-- typo fix. A non-zero here on production means one of those did not run.'

\echo ''
\echo '-- The pairs themselves, if any:'
SELECT a.day,
       pa.title AS package_a, (a."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS a_from,
       pb.title AS package_b, (b."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS b_from
FROM "Schedule" a JOIN "Schedule" b
  ON a.id < b.id
 AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)')
LEFT JOIN "Package" pa ON pa.id = a."packageId"
LEFT JOIN "Package" pb ON pb.id = b."packageId"
WHERE a."startsAt" IS NOT NULL AND b."startsAt" IS NOT NULL
ORDER BY a.day;

\echo ''
\echo '################ 4. BOOKING STATUS ################'
SELECT
  (SELECT count(*) FROM "Booking" WHERE "status" IS NULL)              AS bookings_without_status,
  -- Every historical booking was settled, so none should look reserved.
  (SELECT count(*) FROM "Booking" WHERE "status" = 'RESERVED'
     AND "holdExpiresAt" IS NULL)                                      AS reserved_without_expiry,
  -- A confirmed booking must have a payment behind it.
  (SELECT count(*) FROM "Booking" WHERE "status" = 'CONFIRMED'
     AND "paymentsId" IS NULL)                                         AS confirmed_without_payment,
  -- Cascade check: nothing may point at a schedule that no longer exists.
  (SELECT count(*) FROM "Booking" b LEFT JOIN "Schedule" s ON s.id = b."scheduleId"
    WHERE s.id IS NULL)                                                AS orphan_bookings;

\echo ''
\echo '################ 5. NOTHING WAS LOST ################'
\echo '-- Compare against 000_audit.sql section 5 on the SAME database.'
\echo '-- Production expectation: bookings 1849 -> 1838 and schedules 747 -> 639.'
\echo '-- 002 deletes 2 empty junk rows plus both 2026-05-03 17:30 rows (11'
\echo '-- bookings, owner decision); 003 replaces 229 slot markers with 125'
\echo '-- closures. Payments are NOT cascaded and stay at their original count.'
SELECT (SELECT count(*) FROM "Booking")                                       AS bookings,
       (SELECT count(*) FROM "Schedule")                                      AS schedules,
       (SELECT count(*) FROM "Schedule" WHERE "scheduleStatus" =  'BLOCKED')  AS closures,
       (SELECT count(*) FROM "Schedule" WHERE "scheduleStatus" <> 'BLOCKED')  AS sailings,
       (SELECT count(*) FROM "User")                                          AS users,
       (SELECT count(*) FROM "Payments")                                      AS payments;

\echo ''
\echo '-- Seats per schedule must be untouched by the migration: it moved no'
\echo '-- booking between schedules. Spot-check the ten busiest.'
SELECT s.day, p.title,
       (s."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS departs_ist,
       count(b.id) AS bookings,
       sum(b."numOfAdults" + b."numOfChildren" + b."numOfBaby") AS seats
FROM "Schedule" s
JOIN "Booking" b ON b."scheduleId" = s.id
LEFT JOIN "Package" p ON p.id = s."packageId"
GROUP BY s.day, p.title, s."startsAt"
ORDER BY seats DESC NULLS LAST
LIMIT 10;

\echo ''
\echo '################ 6. THE FEATURE ################'
\echo '-- Zero before the migration, because @@unique([day, schedulePackage])'
\echo '-- made it unrepresentable. Non-zero here means an admin has already'
\echo '-- created a second departure - the whole point of the change.'
SELECT count(*) AS packages_with_multiple_departures_in_a_day
FROM (SELECT day, "packageId" FROM "Schedule"
       WHERE "packageId" IS NOT NULL AND "scheduleStatus" <> 'BLOCKED'
       GROUP BY 1, 2 HAVING count(*) > 1) t;

\echo ''
\echo '=== VERIFY COMPLETE — proceed to 006_contract.sql only if sections 1, 3'
\echo '=== and 4 are all 0, and section 5 matches the audit. Section 3 is a single'
\echo '=== total now: the constraint is global, so ANY pair aborts the contract.'
