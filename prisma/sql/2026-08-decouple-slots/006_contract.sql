-- 006_contract.sql — drop the slot model and freeze the new invariants.
--
-- THIS IS THE ONLY IRREVERSIBLE STEP. After it, `schedulePackage` and the
-- SCHEDULED_TIME type are gone and the way back is the dump.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-decouple-slots/006_contract.sql
--
-- Do not run until ALL of these hold:
--   1. The application version that reads schedules by ID and time — not by
--      slot — is deployed. Unlike the tz migration there is no lead-time
--      soak here, because nothing persists a slot value between request and
--      payment once notes carry only { bookingId, v }.
--   2. 005_verify.sql: section 1 all 0, section 3 `overlapping_pairs_total` = 0
--      (the constraint is global — ANY overlap aborts this step), section 4 all 0.
--   3. `prisma migrate diff --from-url "$DATABASE_URL"
--       --to-schema-datamodel prisma/schema.prisma --script` is empty.
--   4. A fresh `make db-dump` has been taken AND confirmed restorable.

BEGIN;

-- ------------------------------------------------------------- Booking
-- Nullable since 001 only so it could be added to 1849 populated rows.
-- schema.prisma declares it required with NO default, deliberately: every write
-- site must state whether it is reserving or confirming.
ALTER TABLE "Booking" ALTER COLUMN "status" SET NOT NULL;

-- ------------------------------------------------------------ Schedule
-- THE DROP. `@@unique([day, schedulePackage])` disappears with the column, and
-- with it the cap of one sailing per (day, slot).
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_day_schedulePackage_key";
DROP INDEX IF EXISTS "Schedule_day_schedulePackage_key";
ALTER TABLE "Schedule" DROP COLUMN IF EXISTS "schedulePackage";

-- Tightened from "unless BLOCKED". A BLOCKED row is now a CLOSURE over a real
-- window rather than a slot marker, so it needs instants exactly as much as a
-- sailing does — and a NULL range would sit outside the exclusion constraint
-- below, silently unconstrained.
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_instants_present";
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_instants_present"
  CHECK ("startsAt" IS NOT NULL AND "endsAt" IS NOT NULL);

-- A closure takes the boat off the water; it is not "this package is off". If
-- one package needs suppressing while another sails, that is two sailings and a
-- gap, not a closure.
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_closure_has_no_package";
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_closure_has_no_package"
  CHECK ("scheduleStatus" <> 'BLOCKED' OR "packageId" IS NULL);

-- A sailing without a package cannot be priced, described or booked.
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_sailing_has_package";
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_sailing_has_package"
  CHECK ("scheduleStatus" = 'BLOCKED' OR "packageId" IS NOT NULL);

-- ------------------------------------------- THE OVERLAP CONSTRAINT
--
-- Replaces 2026-08-schedule-overlap/001, which never reached production. Two
-- changes:
--
-- 1. WIDER — the `scheduleStatus <> 'BLOCKED'` term is gone, so CLOSURES are
--    policed too. That is what makes a closure mean anything: previously a
--    BLOCKED row was exempt, so nothing at the database level stopped a sailing
--    being created straight through one. It is also what makes a whole-day
--    closure work without any new mechanism — a 1440-minute closure simply
--    excludes everything that day.
--
-- 2. GLOBAL — every row, every date, no cutoff.
--
--    An exclusion constraint validates on ADD, so a single surviving overlap
--    aborts this statement. That is why the original overlap constraint was
--    never applied to production, and this file carried a
--    `startsAt >= TIMESTAMPTZ '2026-06-01 00:00:00+05:30'` grandfather clause
--    for a while. Both historical pairs are now resolved upstream instead:
--
--      - 2026-05-03, the two 17:30 rows: deleted in 002 on the owner's
--        decision. It was a one-evening substitution, not two concurrent
--        sailings — see the evidence in that file's header.
--      - 2025-11-13, the "Exlusive Packages" typo row: never a data problem at
--        all. It was a 960-minute phantom left behind because the tz backfill
--        was not re-run after 2026-08-tz/002_resolve_known_typos.sql corrected
--        its `fromTime`. Re-running it (rehearse.sh step 2b-bis) puts the row
--        at 11:00-15:00 and the overlap disappears.
--
--    Dropping the cutoff also closes a hole it had: a partial-index predicate
--    must hold for BOTH rows before they are compared, so a new post-cutoff row
--    overlapping an old pre-cutoff one was never caught by the database at all.
--
--    The two IS NOT NULL terms stay. They are redundant while
--    `Schedule_instants_present` above holds, but they keep the predicate
--    well-defined if that CHECK is ever dropped, and they cost nothing.
ALTER TABLE "Schedule" DROP CONSTRAINT IF EXISTS "Schedule_no_overlapping_sailings";
ALTER TABLE "Schedule"
  ADD CONSTRAINT "Schedule_no_overlapping_sailings"
  EXCLUDE USING gist (
    -- '[)' half-open, so touching endpoints do NOT conflict: a 10:00-12:00
    -- breakfast and a 12:00-14:00 lunch are back-to-back, not a clash. Same
    -- comparison `intervalsOverlap` makes in src/lib/helpers/scheduleOverlap.ts;
    -- the two must stay in step.
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  )
  WHERE (
    "startsAt" IS NOT NULL
    AND "endsAt" IS NOT NULL
  );

-- Still no btree_gist. This excludes on a RANGE ALONE; btree_gist is needed only
-- to put a SCALAR equality (`WITH =`) alongside it. If a second boat is ever
-- added this becomes `EXCLUDE USING gist ("boatId" WITH =, tstzrange(...) WITH
-- &&)` and THAT will need the extension.

-- ---------------------------------------------------------- BookingLink
-- The link already snapshots scheduleStartsAt/scheduleEndsAt, so the slot was
-- pure duplication here too.
DO $$
BEGIN
  IF to_regclass('public."BookingLink"') IS NOT NULL THEN
    ALTER TABLE "BookingLink" DROP COLUMN IF EXISTS "schedulePackage";
  END IF;
END $$;

-- ---------------------------------------------------------------- type
-- Last: every column using it must be gone first.
DROP TYPE IF EXISTS "SCHEDULED_TIME";

COMMIT;

\echo ''
\echo '=== Constraints now enforcing the model ==='
SELECT conrelid::regclass AS "table", conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype IN ('c', 'x')
  AND conrelid::regclass::text IN ('"Schedule"', '"Package"', '"BookingLink"', '"Booking"',
                                   'Schedule', 'Package', 'BookingLink', 'Booking')
ORDER BY 1, 2;

\echo ''
\echo '=== SCHEDULED_TIME is gone (expect 0) ==='
SELECT count(*) AS scheduled_time_type_remaining FROM pg_type WHERE typname = 'SCHEDULED_TIME';
