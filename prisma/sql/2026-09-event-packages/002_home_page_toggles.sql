-- 2026-09-event-packages / 002 — home-page placement as toggles
--
-- The home page chose sections by string match on Package.packageType:
-- "normal" -> package carousel and the main grid, "special" -> the Special
-- Cruises section, anything else -> nowhere. Two booleans replace it, and are
-- backfilled from that match so every package stays exactly where it is.
--
-- The backfill runs once (the ledger records this step), so it cannot later
-- overwrite a toggle an admin has changed. migrate.sh runs this BEFORE
-- catchup-current, while packageType still exists; 003 then drops it.
--
-- The backfill is guarded on packageType existing. A database whose shape was
-- already pushed from the current schema.prisma (no packageType, both toggles
-- present) has nothing to backfill from, and must not abort the run here.
--
-- Down:
--   ALTER TABLE "Package" DROP COLUMN "showInCarousel",
--                         DROP COLUMN "showInSpecialSection";

ALTER TABLE "Package"
  ADD COLUMN IF NOT EXISTS "showInCarousel"       BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "showInSpecialSection" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Package'
       AND column_name = 'packageType'
  ) THEN
    UPDATE "Package" SET "showInCarousel" = true       WHERE "packageType" = 'normal';
    UPDATE "Package" SET "showInSpecialSection" = true WHERE "packageType" = 'special';
  END IF;
END $$;
