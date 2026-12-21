-- 2026-10-checkout-leads / 003 — the call list: people added from Admin > Customers
--
-- Additive and reversible. A new table and enum; nothing existing changes.
--
-- An abandoned checkout keeps its follow-up on its own Booking row (001/002).
-- A person picked from Admin > Customers has no such row — they dropped out
-- before the booking-first checkout existed, or they sailed and are being
-- invited back — so their follow-up lives here, with the same columns, and the
-- Leads queue reads both.
--
-- DDL copied from `prisma migrate diff` so the drift check stays empty; guarded
-- because a database walking the full chain may already have it from
-- catchup-current.
--
-- Down:
--   DROP TABLE "CallListEntry";
--   DROP TYPE "CALL_SOURCE";

DO $$
BEGIN
  CREATE TYPE "CALL_SOURCE" AS ENUM ('DROPPED_OUT', 'PAST_CUSTOMER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS "CallListEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" "CALL_SOURCE" NOT NULL,
    "reason" TEXT,
    "leadStatus" "LEAD_STATUS",
    "leadNote" TEXT,
    "leadUpdatedAt" TIMESTAMPTZ(3),
    "followUpAt" TIMESTAMPTZ(3),
    "callAttempts" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CallListEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CallListEntry_userId_idx" ON "CallListEntry"("userId");

DO $$
BEGIN
  ALTER TABLE "CallListEntry"
    ADD CONSTRAINT "CallListEntry_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
