-- 2026-08 schedule overlap, step 1 of 2: READ-ONLY AUDIT
--
-- Run this BEFORE 001. It answers the only question that matters: does the
-- target database already contain sailings that overlap each other? If it does,
-- 001 will fail — an exclusion constraint is validated against existing rows —
-- and the rows have to be resolved by hand first.
--
-- Every statement here is a SELECT. Safe to run against production at any time.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-schedule-overlap/000_audit.sql

\echo '== 1. Sailings that overlap another sailing =============================='
-- The pairs 001 would reject. MUST be empty before applying the constraint.
--
-- `a.id < b.id` rather than `a.id <> b.id` so each clashing pair is reported
-- once rather than twice.
--
-- Half-open [start, end): touching endpoints are back-to-back, not a clash,
-- which is how the schedule is actually run. `&&` on a '[)' range gives exactly
-- that, and is the same comparison the constraint itself will use.
SELECT
  a."id"              AS a_id,
  a."day"             AS a_day,
  a."schedulePackage" AS a_slot,
  pa."title"          AS a_package,
  a."startsAt"        AS a_starts,
  a."endsAt"          AS a_ends,
  b."id"              AS b_id,
  b."day"             AS b_day,
  b."schedulePackage" AS b_slot,
  pb."title"          AS b_package,
  b."startsAt"        AS b_starts,
  b."endsAt"          AS b_ends
FROM "Schedule" a
JOIN "Schedule" b
  ON a."id" < b."id"
 AND tstzrange(a."startsAt", a."endsAt", '[)')
  && tstzrange(b."startsAt", b."endsAt", '[)')
LEFT JOIN "Package" pa ON pa."id" = a."packageId"
LEFT JOIN "Package" pb ON pb."id" = b."packageId"
WHERE a."scheduleStatus" <> 'BLOCKED'
  AND b."scheduleStatus" <> 'BLOCKED'
  AND a."startsAt" IS NOT NULL AND a."endsAt" IS NOT NULL
  AND b."startsAt" IS NOT NULL AND b."endsAt" IS NOT NULL
ORDER BY a."startsAt", a."id";

\echo ''
\echo '== 2. How many, and how many carry bookings ============================='
-- An overlapping pair with no bookings on either side can be deleted or moved
-- freely. One with bookings on both needs somebody to phone a customer, so it
-- is worth knowing the split before planning the window.
WITH clashes AS (
  SELECT a."id" AS a_id, b."id" AS b_id
  FROM "Schedule" a
  JOIN "Schedule" b
    ON a."id" < b."id"
   AND tstzrange(a."startsAt", a."endsAt", '[)')
    && tstzrange(b."startsAt", b."endsAt", '[)')
  WHERE a."scheduleStatus" <> 'BLOCKED'
    AND b."scheduleStatus" <> 'BLOCKED'
    AND a."startsAt" IS NOT NULL AND a."endsAt" IS NOT NULL
    AND b."startsAt" IS NOT NULL AND b."endsAt" IS NOT NULL
)
SELECT
  count(*)                                              AS clashing_pairs,
  count(*) FILTER (WHERE ba.n = 0 AND bb.n = 0)         AS both_sides_empty,
  count(*) FILTER (WHERE ba.n > 0 AND bb.n > 0)         AS both_sides_booked,
  count(*) FILTER (WHERE (ba.n > 0) <> (bb.n > 0))      AS one_side_booked
FROM clashes c
JOIN LATERAL (
  SELECT count(*) AS n FROM "Booking" WHERE "scheduleId" = c.a_id
) ba ON TRUE
JOIN LATERAL (
  SELECT count(*) AS n FROM "Booking" WHERE "scheduleId" = c.b_id
) bb ON TRUE;

\echo ''
\echo '== 3. Rows the constraint will simply ignore ============================'
-- Sanity check, not a gate. BLOCKED markers and rows with no instants are
-- outside the constraint's WHERE clause, so they can overlap anything.
SELECT
  count(*) FILTER (WHERE "scheduleStatus" = 'BLOCKED')                AS blocked_rows,
  count(*) FILTER (WHERE "startsAt" IS NULL OR "endsAt" IS NULL)      AS rows_without_instants,
  count(*)                                                            AS total_rows
FROM "Schedule";

\echo ''
\echo '== 4. Is btree_gist required? =========================================='
-- NO — and this is worth stating because it was assumed otherwise.
--
-- btree_gist is needed only to put a SCALAR equality (`WITH =`) into a gist
-- exclusion constraint. 001 excludes on a range alone, and range types carry a
-- gist opclass in core Postgres, so no extension is involved. Verified on this
-- stack's PG16 against a database with zero extensions installed.
--
-- This query is here so the claim can be re-checked on the target server rather
-- than trusted. `range_ops` present means the constraint can be created.
SELECT
  (SELECT count(*) FROM pg_extension WHERE extname = 'btree_gist')  AS btree_gist_installed,
  (SELECT count(*) FROM pg_opclass o
     JOIN pg_am a ON a.oid = o.opcmethod
    WHERE a.amname = 'gist' AND o.opcname = 'range_ops')            AS gist_range_ops_available;
