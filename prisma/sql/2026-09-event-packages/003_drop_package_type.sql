-- 2026-09-event-packages / 003 — drop Package.packageType
--
-- IRREVERSIBLE for the values. 002 already copied the only meaning the column
-- ever had into `showInCarousel` / `showInSpecialSection`; nothing in the app
-- reads it after that. The remaining values were labels nobody used ("premium",
-- "Custom"). Restore from a pre-migration dump if they are ever wanted.
--
-- MUST run after 002, whose backfill reads this column. migrate.sh runs the
-- 2026-09 steps before catchup-current for exactly that reason: a catch-up to
-- the current schema.prisma would drop the column first. The IF EXISTS makes
-- this a no-op wherever that has already happened.

DROP INDEX IF EXISTS "Package_packageType_idx";
ALTER TABLE "Package" DROP COLUMN IF EXISTS "packageType";
