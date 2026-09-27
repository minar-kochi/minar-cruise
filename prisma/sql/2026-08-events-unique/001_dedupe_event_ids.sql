-- 001_dedupe_event_ids.sql — make Events.eventId ready for a UNIQUE constraint.
--
-- WHY
-- `Events.eventId` is Razorpay's `x-razorpay-event-id` and the webhook's
-- idempotency key, but it was only `@@index`ed. `processEvent` reads the key and
-- then inserts, so two concurrent deliveries of one event both read nothing and
-- both insert. schema.prisma now declares it `@unique`; `prisma db push` will
-- refuse to create that constraint while duplicate rows exist.
--
-- WHAT SURVIVES
-- The oldest row per eventId — that is the delivery that actually ran the
-- handler and, on the happy path, carries `bookingId` and `status = SUCCESS`.
-- Later rows are the losers of a race and hold nothing the first does not.
--
-- The tie-break is (createdAt, id) so the choice is total and deterministic:
-- `createdAt` alone can tie at millisecond resolution, which is exactly when
-- these rows are created.
--
-- ORDER OF OPERATIONS
--   1. Run the SELECT below and read the count. If it is 0, nothing to do —
--      go straight to `prisma db push`.
--   2. Take a dump: `make db-dump`.
--   3. Run this file.
--   4. `prisma db push` to add the constraint.
--
-- This file is NOT run by `make test-db-setup`; the test database is built from
-- schema.prisma, which already has the constraint. It exists for production.

BEGIN;

-- ---------------------------------------------------------------- inspect
-- How many rows would be removed, and which keys are affected. Run this on its
-- own first — it is the whole reason this is a hand-run file and not a migration.
--
--   SELECT "eventId", count(*) AS deliveries
--   FROM "Events"
--   GROUP BY "eventId"
--   HAVING count(*) > 1
--   ORDER BY deliveries DESC;

-- Refuse to run silently against a set that includes a duplicate carrying a
-- booking the survivor does not. That would mean the LATER delivery is the one
-- that did the work, and picking the oldest would orphan it — a case that needs
-- a human, not a DELETE.
DO $$
DECLARE
  conflicting int;
BEGIN
  SELECT count(*) INTO conflicting
  FROM (
    SELECT "eventId"
    FROM "Events"
    GROUP BY "eventId"
    HAVING count(*) > 1
       AND count(DISTINCT "bookingId") FILTER (WHERE "bookingId" IS NOT NULL) > 0
       AND (array_agg("bookingId" ORDER BY "createdAt", "id"))[1] IS NULL
  ) AS bad;

  IF conflicting > 0 THEN
    RAISE EXCEPTION
      'Refusing to dedupe: % eventId(s) have a booking on a NON-oldest row. Resolve by hand.',
      conflicting;
  END IF;
END $$;

-- ---------------------------------------------------------------- dedupe
DELETE FROM "Events" e
USING (
  SELECT
    "id",
    row_number() OVER (PARTITION BY "eventId" ORDER BY "createdAt", "id") AS rn
  FROM "Events"
) ranked
WHERE e."id" = ranked."id"
  AND ranked.rn > 1;

-- ---------------------------------------------------------------- verify
DO $$
DECLARE
  remaining int;
BEGIN
  SELECT count(*) INTO remaining
  FROM (
    SELECT 1 FROM "Events" GROUP BY "eventId" HAVING count(*) > 1
  ) AS dupes;

  IF remaining > 0 THEN
    RAISE EXCEPTION 'Still % duplicated eventId(s) after dedupe', remaining;
  END IF;
END $$;

COMMIT;

-- After this commits, `prisma db push` can add:
--   ALTER TABLE "Events" ADD CONSTRAINT "Events_eventId_key" UNIQUE ("eventId");
-- and the redundant "Events_eventId_idx" is dropped, since UNIQUE builds its own.
