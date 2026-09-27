-- 2026-08 schedule overlap, step 2 of 2: THE CONSTRAINT
--
-- Run 000_audit.sql first. Section 1 of it MUST come back empty — an exclusion
-- constraint is validated against existing rows, so this file will simply fail
-- if the calendar already contains an overlapping pair. That failure is safe
-- (the transaction rolls back) but it is better to know beforehand.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-schedule-overlap/001_exclude_overlapping_sailings.sql
--
-- Reversible: see the DROP at the bottom of this file.
--
--
-- ## Why this exists when the app already checks
--
-- `findOverlappingSchedule` (src/db/data/dto/schedule/overlap.ts) is
-- check-then-write. Two concurrent creates can both read "no conflict" and both
-- write, and there are now three writers — the two admin procedures, the
-- customer intent-time check, and the payment webhook. The app check stays: it
-- is what produces a readable message naming the clashing package. This is what
-- makes the invariant actually true.
--
--
-- ## Why no btree_gist
--
-- The received wisdom is that this needs the btree_gist extension. It does not.
-- btree_gist is required to put a SCALAR equality (`WITH =`) into a gist
-- exclusion constraint — the classic `EXCLUDE USING gist (room WITH =, during
-- WITH &&)` shape. This constraint excludes on a RANGE ALONE, and range types
-- carry a gist opclass in core Postgres.
--
-- Verified on this stack's PG16 against a database with zero extensions
-- installed: the constraint was created, a back-to-back sailing accepted, an
-- overlapping one rejected, and `SELECT count(*) FROM pg_extension WHERE
-- extname='btree_gist'` returned 0 throughout. Section 4 of the audit re-checks
-- this on the target server.
--
-- It matters because "needs an extension on production" is what kept this
-- deferred, and it was never true.
--
--
-- ## Why there is no boat/package key in the constraint
--
-- There is one boat. A BREAKFAST and a LUNCH cannot sail at the same time
-- whatever packages they belong to, which is exactly the case the
-- `@@unique([day, schedulePackage])` constraint cannot see. The app-level check
-- has always been global for the same reason; the two agree by construction.
--
-- If a second boat is ever added, this becomes
-- `EXCLUDE USING gist (boatId WITH =, tstzrange(...) WITH &&)` — and THAT will
-- need btree_gist, because it introduces a scalar equality.

BEGIN;

-- Fail loudly and early rather than leaving a half-applied migration.
DO $$
DECLARE
  clashing int;
BEGIN
  SELECT count(*) INTO clashing
  FROM "Schedule" a
  JOIN "Schedule" b
    ON a."id" < b."id"
   AND tstzrange(a."startsAt", a."endsAt", '[)')
    && tstzrange(b."startsAt", b."endsAt", '[)')
  WHERE a."scheduleStatus" <> 'BLOCKED'
    AND b."scheduleStatus" <> 'BLOCKED'
    AND a."startsAt" IS NOT NULL AND a."endsAt" IS NOT NULL
    AND b."startsAt" IS NOT NULL AND b."endsAt" IS NOT NULL;

  IF clashing > 0 THEN
    RAISE EXCEPTION
      'Refusing to add the constraint: % overlapping sailing pair(s) already exist. Run 000_audit.sql and resolve them first.',
      clashing;
  END IF;
END $$;

-- Idempotent: re-running this file is a no-op rather than an error.
ALTER TABLE "Schedule"
  DROP CONSTRAINT IF EXISTS "Schedule_no_overlapping_sailings";

ALTER TABLE "Schedule"
  ADD CONSTRAINT "Schedule_no_overlapping_sailings"
  EXCLUDE USING gist (
    -- '[)' — half-open, so touching endpoints do NOT conflict. A 10:00–12:00
    -- breakfast and a 12:00–14:00 lunch are back-to-back, which is how the
    -- schedule is actually run. This is the same comparison `intervalsOverlap`
    -- makes in src/lib/helpers/scheduleOverlap.ts, and the two must stay in
    -- step.
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  )
  WHERE (
    -- A BLOCKED row is a "this slot is closed" marker with no sailing, so it
    -- cannot collide with one. Matches the `scheduleStatus: { not: "BLOCKED" }`
    -- term in findOverlappingSchedule.
    "scheduleStatus" <> 'BLOCKED'
    -- Belt and braces: `Schedule_instants_present` already requires both
    -- instants on any non-BLOCKED row, but a NULL range would be silently
    -- unconstrained rather than rejected, so it is excluded explicitly.
    AND "startsAt" IS NOT NULL
    AND "endsAt" IS NOT NULL
  );

COMMIT;

-- Verification — both should report the constraint present.
--
--   SELECT conname, pg_get_constraintdef(oid)
--     FROM pg_constraint
--    WHERE conrelid = '"Schedule"'::regclass
--      AND conname = 'Schedule_no_overlapping_sailings';
--
-- To reverse:
--
--   ALTER TABLE "Schedule" DROP CONSTRAINT "Schedule_no_overlapping_sailings";
--
-- Note this constraint is invisible to Prisma — `prisma db push` neither creates
-- nor drops it, exactly like the six CHECKs in 2026-08-tz/004_contract.sql.
-- tests/setup-test-db.sh applies it so the suite runs against the real shape.
