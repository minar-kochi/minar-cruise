-- 2026-10-checkout-leads / 001 — abandoned-checkout follow-up on Booking
--
-- Additive and reversible. Every column is nullable and nothing is backfilled:
--
--   holdReleasedAt         set by user.releaseCheckoutHold when the customer
--                          closes the Razorpay modal unpaid
--   checkoutFailureReason  the last failed attempt's reason, read at release
--   leadStatus             the admin's follow-up (Admin > Leads); NULL = not
--   leadNote               followed up yet
--   leadUpdatedAt
--
-- Existing abandoned holds simply show up as "not followed up yet" with no
-- release time, which is the truth for them.
--
-- Guarded throughout because a database walking the full chain may already have
-- these from catchup-current, which diffs against the current schema.prisma.
-- Postgres has no CREATE TYPE IF NOT EXISTS, hence the DO block.
--
-- Down:
--   ALTER TABLE "Booking"
--     DROP COLUMN "holdReleasedAt", DROP COLUMN "checkoutFailureReason",
--     DROP COLUMN "leadStatus", DROP COLUMN "leadNote", DROP COLUMN "leadUpdatedAt";
--   DROP TYPE "LEAD_STATUS";

DO $$
BEGIN
  CREATE TYPE "LEAD_STATUS" AS ENUM ('CONTACTED', 'CONVERTED', 'NOT_INTERESTED', 'UNREACHABLE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS "holdReleasedAt"        TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "checkoutFailureReason" TEXT,
  ADD COLUMN IF NOT EXISTS "leadStatus"            "LEAD_STATUS",
  ADD COLUMN IF NOT EXISTS "leadNote"              TEXT,
  ADD COLUMN IF NOT EXISTS "leadUpdatedAt"         TIMESTAMPTZ(3);
