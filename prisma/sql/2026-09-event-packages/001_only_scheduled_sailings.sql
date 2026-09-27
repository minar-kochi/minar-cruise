-- 2026-09-event-packages / 001 — Package.onlyScheduledSailings
--
-- Additive and reversible. A package with this flag can be booked only on the
-- sailings an admin created (a New Year's Eve cruise); it never lets a large
-- party open a new date. Every existing package keeps today's behaviour, which
-- is what the `false` default means.
--
-- IF NOT EXISTS because a database walking the full chain already gets the
-- column from catchup-current, which diffs against the current schema.prisma.
--
-- Down:
--   ALTER TABLE "Package" DROP COLUMN "onlyScheduledSailings";

ALTER TABLE "Package"
  ADD COLUMN IF NOT EXISTS "onlyScheduledSailings" BOOLEAN NOT NULL DEFAULT false;
