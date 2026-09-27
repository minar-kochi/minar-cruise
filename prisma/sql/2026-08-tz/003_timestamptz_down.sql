-- 003_timestamptz_down.sql — reverses 003_timestamptz.sql.
--
-- `timestamptz AT TIME ZONE 'UTC'` yields the naive UTC wall-clock value, which
-- is exactly what the columns held before. Round-trips losslessly.
--
-- The USING clause matters here for the same reason it does on the way up: a
-- bare `SET DATA TYPE timestamp(3)` renders each instant in the SESSION's
-- TimeZone, so running the DOWN from a laptop in IST would shift every value by
-- 5h30m with no error. Stating 'UTC' makes the result independent of the caller.
--
-- Each ALTER is guarded on the table existing, mirroring 003_timestamptz.sql.
-- The reason is the same and it is not hypothetical: production lags this branch
-- and has no AmenityItem / BookingConfig / SiteConfig / SiteSectionVisibility /
-- BookingLink. Without the guard the first missing table raises 42P01 inside the
-- transaction, the whole BEGIN..COMMIT rolls back, and NOTHING reverts — which
-- is the worst possible outcome for a rollback script, because it is the one you
-- reach for when something is already wrong.
--
-- Same table order as the up script, and one ALTER per table so each table is
-- rewritten exactly once. ALTER ... TYPE takes ACCESS EXCLUSIVE; the largest
-- table here is ~2k rows, so this is milliseconds, but the lock is total.

SET TIME ZONE 'UTC';  -- belt and braces; the USING clauses make it redundant

BEGIN;

DO $$
BEGIN
  IF to_regclass('public."AmenityItem"') IS NOT NULL THEN
    ALTER TABLE "AmenityItem"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Blog"') IS NOT NULL THEN
    ALTER TABLE "Blog"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."BlogSeo"') IS NOT NULL THEN
    ALTER TABLE "BlogSeo"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Booking"') IS NOT NULL THEN
    ALTER TABLE "Booking"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."BookingConfig"') IS NOT NULL THEN
    ALTER TABLE "BookingConfig"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."BookingLink"') IS NOT NULL THEN
    ALTER TABLE "BookingLink"
  ALTER COLUMN "paidAt" TYPE timestamp(3) USING "paidAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "expiresAt" TYPE timestamp(3) USING "expiresAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Events"') IS NOT NULL THEN
    ALTER TABLE "Events"
  ALTER COLUMN "lastProcessingAttempt" TYPE timestamp(3) USING "lastProcessingAttempt" AT TIME ZONE 'UTC',
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Image"') IS NOT NULL THEN
    ALTER TABLE "Image"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Package"') IS NOT NULL THEN
    ALTER TABLE "Package"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."PackageSeo"') IS NOT NULL THEN
    ALTER TABLE "PackageSeo"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Payments"') IS NOT NULL THEN
    ALTER TABLE "Payments"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Schedule"') IS NOT NULL THEN
    ALTER TABLE "Schedule"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."Seo"') IS NOT NULL THEN
    ALTER TABLE "Seo"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."SiteConfig"') IS NOT NULL THEN
    ALTER TABLE "SiteConfig"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."SiteSectionVisibility"') IS NOT NULL THEN
    ALTER TABLE "SiteSectionVisibility"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public."TaxConfiguration"') IS NOT NULL THEN
    ALTER TABLE "TaxConfiguration"
  ALTER COLUMN "createdAt" TYPE timestamp(3) USING "createdAt" AT TIME ZONE 'UTC',
  ALTER COLUMN "updatedAt" TYPE timestamp(3) USING "updatedAt" AT TIME ZONE 'UTC';
  END IF;
END $$;

COMMIT;

-- Confirm every column 003 converted is naive again. Expect 0 rows.
--
-- Deliberately NOT `count(*) WHERE data_type = 'timestamp with time zone'`:
-- 001_expand.sql adds Schedule.startsAt/endsAt (and BookingLink's
-- scheduleStartsAt/scheduleEndsAt) as timestamptz from birth. Those are new
-- columns, not converted ones — undoing them is 001's business, not this file's
-- — so a blanket count would always be non-zero here and the check would be
-- noise. Scope it to exactly the (table, column) pairs 003 touches.
SELECT table_name, column_name, data_type AS still_aware
FROM information_schema.columns
WHERE table_schema = 'public'
  AND data_type = 'timestamp with time zone'
  AND (table_name, column_name) IN (
    VALUES
      ('AmenityItem','createdAt'),           ('AmenityItem','updatedAt'),
      ('Blog','createdAt'),                  ('Blog','updatedAt'),
      ('BlogSeo','createdAt'),               ('BlogSeo','updatedAt'),
      ('Booking','createdAt'),               ('Booking','updatedAt'),
      ('BookingConfig','createdAt'),         ('BookingConfig','updatedAt'),
      ('BookingLink','paidAt'),              ('BookingLink','expiresAt'),
      ('BookingLink','createdAt'),           ('BookingLink','updatedAt'),
      ('Events','lastProcessingAttempt'),
      ('Events','createdAt'),                ('Events','updatedAt'),
      ('Image','createdAt'),                 ('Image','updatedAt'),
      ('Package','createdAt'),               ('Package','updatedAt'),
      ('PackageSeo','createdAt'),            ('PackageSeo','updatedAt'),
      ('Payments','createdAt'),              ('Payments','updatedAt'),
      ('Schedule','createdAt'),              ('Schedule','updatedAt'),
      ('Seo','createdAt'),                   ('Seo','updatedAt'),
      ('SiteConfig','createdAt'),            ('SiteConfig','updatedAt'),
      ('SiteSectionVisibility','createdAt'), ('SiteSectionVisibility','updatedAt'),
      ('TaxConfiguration','createdAt'),      ('TaxConfiguration','updatedAt')
  )
ORDER BY table_name, column_name;
