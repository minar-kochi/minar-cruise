-- 001_expand.sql — additive only. Safe to run against a live database.
--
-- Adds the reservation columns and BOOKING_STATUS. Nothing is dropped and no
-- existing column changes meaning, so the running application keeps working
-- unchanged after this step. The drops live in 006_contract.sql.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-decouple-slots/001_expand.sql
--
-- Reversible: 001_expand_down.sql.
-- Idempotent: every statement guards itself, so re-running is a no-op.
--
--
-- ## Why `status` arrives nullable
--
-- `Booking` has 1849 rows in production. A NOT NULL column with no default
-- cannot be added to a populated table, and giving it a DEFAULT would be worse:
-- the schema deliberately declares `status BOOKING_STATUS` with no default so
-- that every write site has to state its intent and the compiler finds them
-- all. So: add nullable here, backfill in 004, set NOT NULL in 006.

BEGIN;

-- ---------------------------------------------------------------- enum
-- CREATE TYPE has no IF NOT EXISTS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'BOOKING_STATUS') THEN
    -- Declaration order must match prisma/schema.prisma. `db push` emits
    -- ALTER TYPE ... ADD VALUE (appending) while `migrate diff --from-empty`
    -- emits declaration order, so a future member must be APPENDED in both
    -- places or production and minar_test disagree forever.
    CREATE TYPE "BOOKING_STATUS" AS ENUM (
      'RESERVED', 'CONFIRMED', 'EXPIRED', 'CANCELLED', 'ADMIN_HOLD'
    );
  END IF;
END $$;

-- ------------------------------------------------------------- Booking
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "status"           "BOOKING_STATUS";
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "holdExpiresAt"    TIMESTAMPTZ(3);
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "razorpayOrderId"  TEXT;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "quotedTotalPaise" INTEGER;

-- A RESERVED booking has no payment yet. This is the one existing column whose
-- nullability changes, and it only ever loosens, so no row can be invalidated.
ALTER TABLE "Booking" ALTER COLUMN "paymentsId" DROP NOT NULL;

-- The foreign key has to follow the nullability.
--
-- Prisma's referential default for a REQUIRED relation is ON DELETE RESTRICT
-- and for an OPTIONAL one it is ON DELETE SET NULL, so leaving the constraint
-- alone leaves the database disagreeing with schema.prisma. It is invisible
-- until you run the drift check — which is exactly where this was caught:
--
--   prisma migrate diff --from-url "$DATABASE_URL" \
--     --to-schema-datamodel prisma/schema.prisma --script
--
-- must come back empty, and it did not.
ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_paymentsId_fkey";
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_paymentsId_fkey"
  FOREIGN KEY ("paymentsId") REFERENCES "Payments"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- One booking per Razorpay order. This is what lets the webhook assert that the
-- order it was handed is the one we actually reserved against, instead of
-- trusting the payload to describe itself honestly.
CREATE UNIQUE INDEX IF NOT EXISTS "Booking_razorpayOrderId_key"
  ON "Booking" ("razorpayOrderId");

-- The seat count runs on every booking attempt and again inside the payment
-- transaction's FOR UPDATE window.
CREATE INDEX IF NOT EXISTS "Booking_scheduleId_status_idx"
  ON "Booking" ("scheduleId", "status");

-- Finding holds that lapsed unpaid.
CREATE INDEX IF NOT EXISTS "Booking_status_holdExpiresAt_idx"
  ON "Booking" ("status", "holdExpiresAt");

-- ------------------------------------------------------- BookingConfig
-- Sized against the Razorpay checkout session, not the booking lead time.
ALTER TABLE "BookingConfig"
  ADD COLUMN IF NOT EXISTS "reservationHoldMinutes" INTEGER NOT NULL DEFAULT 15;

-- ------------------------------------------------------------ Schedule
-- "every departure for this package on this date, in running order" — the query
-- behind the departure picker and `alternatives[]`. It only became a multi-row
-- result once @@unique([day, schedulePackage]) went away.
CREATE INDEX IF NOT EXISTS "Schedule_packageId_day_startsAt_idx"
  ON "Schedule" ("packageId", "day", "startsAt");

COMMIT;

\echo ''
\echo '=== 001_expand applied ==='
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'Booking'
  AND column_name IN ('status','holdExpiresAt','razorpayOrderId','quotedTotalPaise','paymentsId')
ORDER BY column_name;
