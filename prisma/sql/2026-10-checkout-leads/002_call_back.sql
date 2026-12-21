-- 2026-10-checkout-leads / 002 — call-back scheduling for abandoned-checkout leads
--
-- Additive and reversible.
--
--   followUpAt    when to ring again after "no answer" or "spoke, call back".
--                 The lead leaves Admin > Leads > To call until then.
--   callAttempts  how many calls have been logged, so staff can see "3rd call".
--   GAVE_UP       a new LEAD_STATUS member: "no response, stop calling". A lead
--                 that does not answer stays in the call queue until a person
--                 decides this; nothing closes it automatically.
--
-- A separate step rather than an edit to 001: 001 is already in the ledger of
-- every rehearsed database, and editing an applied file is reported, not re-run.
--
-- ADD VALUE is appended, matching the member order in schema.prisma (see the
-- append-only note on BOOKING_STATUS). Postgres cannot drop an enum value, so
-- its Down is a type rebuild; nothing uses GAVE_UP until the admin page does.
--
-- Down:
--   ALTER TABLE "Booking" DROP COLUMN "followUpAt", DROP COLUMN "callAttempts";
--   (GAVE_UP: recreate LEAD_STATUS without it and re-cast "leadStatus".)

ALTER TYPE "LEAD_STATUS" ADD VALUE IF NOT EXISTS 'GAVE_UP';

ALTER TABLE "Booking"
  ADD COLUMN IF NOT EXISTS "followUpAt"   TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "callAttempts" INTEGER NOT NULL DEFAULT 0;
