-- 2026-09-event-packages / 000 — private packages stay enquiry-only
--
-- Run by migrate.sh ONLY on a database that did not have
-- Package."isBookableOnline" when the run began — i.e. production on its first
-- migration, where the column arrives mid-chain (catchup-baseline) with its
-- default of true for every row.
--
-- That default used to be harmless for CUSTOM: every CUSTOM package was hidden
-- by category. Since 2026-09-event-packages, CUSTOM is public unless
-- isBookableOnline is false, so without this the "Custom Packages" row would
-- appear in the nav, /search and its own page the moment the chain finished,
-- and take bookings. prisma/seeder/backfillPackageConfig.ts sets the same
-- values, but it is a separate command that a deploy can forget; this cannot be
-- forgotten.
--
-- Deliberately NOT run where the column already existed: there, every value was
-- chosen by an admin (a CUSTOM New Year's Eve cruise that is meant to sell),
-- and overwriting it would be a data change nobody asked for.

UPDATE "Package"
   SET "isBookableOnline" = false
 WHERE "packageCategory" IN ('CUSTOM', 'EXCLUSIVE');
