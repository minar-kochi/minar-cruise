-- 001_expand_down.sql — reverses 001_expand.sql.
--
-- Only valid BEFORE 004_backfill_booking_status.sql has run and while nothing
-- reads the new columns. After 006_contract.sql this is useless: the contract
-- step drops `schedulePackage`, and the way back from there is the dump.
--
-- `paymentsId` is restored to NOT NULL only if no NULL slipped in — i.e. only if
-- no booking was ever reserved without a payment. If reservations have run, that
-- ALTER is skipped and reported, because forcing it would mean deleting real
-- RESERVED bookings.

BEGIN;

DROP INDEX IF EXISTS "Schedule_packageId_day_startsAt_idx";
DROP INDEX IF EXISTS "Booking_status_holdExpiresAt_idx";
DROP INDEX IF EXISTS "Booking_scheduleId_status_idx";
DROP INDEX IF EXISTS "Booking_razorpayOrderId_key";

ALTER TABLE "BookingConfig" DROP COLUMN IF EXISTS "reservationHoldMinutes";

ALTER TABLE "Booking" DROP COLUMN IF EXISTS "quotedTotalPaise";
ALTER TABLE "Booking" DROP COLUMN IF EXISTS "razorpayOrderId";
ALTER TABLE "Booking" DROP COLUMN IF EXISTS "holdExpiresAt";
ALTER TABLE "Booking" DROP COLUMN IF EXISTS "status";

DO $$
DECLARE orphans bigint;
BEGIN
  SELECT count(*) INTO orphans FROM "Booking" WHERE "paymentsId" IS NULL;
  IF orphans = 0 THEN
    ALTER TABLE "Booking" ALTER COLUMN "paymentsId" SET NOT NULL;
    RAISE NOTICE 'paymentsId restored to NOT NULL.';
  ELSE
    RAISE WARNING
      'paymentsId left NULLABLE: % booking(s) have no payment. Resolve them by hand before restoring the constraint.',
      orphans;
  END IF;
END $$;

-- Dropped last: columns using the type must be gone first.
DROP TYPE IF EXISTS "BOOKING_STATUS";

COMMIT;
