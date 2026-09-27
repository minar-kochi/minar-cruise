-- 004_backfill_booking_status.sql — give every existing booking a real status.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-decouple-slots/004_backfill_booking_status.sql
--
-- Idempotent: only rows with a NULL status are touched, so re-running cannot
-- reclassify a booking the application has since moved on.
--
--
-- ## `description` has been doing two jobs
--
-- It is NOT NULL free text, and production carries 137 rows where it holds a
-- status instead of a description — admin capacity block-outs written as fake
-- bookings. Audited distribution (case- and punctuation-normalised):
--
--   CLOSED 99 | BLOCKED 23 | DUMMY 8 | ASLAM 3 | BLOCK 2 | CLOESD 1 | DUMMYH 1
--
-- Note CLOESD, C;LOSED, DUMMYH, and a trailing-newline CLOSED. Because the
-- sentinels are misspelt four different ways, the classifier CANNOT be an
-- allow-list of known words — it would silently confirm the typos as real
-- bookings and hand their seats back to the public.
--
-- So the rule is inverted: anything whose normalised description is not exactly
-- ONLINEPAYMENT is an admin hold. That captures all 137 exactly, and any future
-- typo too.
--
--
-- ## Why ADMIN_HOLD consumes seats
--
-- These rows carry real counts — 11,550 adults under CLOSED alone, several at
-- exactly maxBoatSeat. They exist to take the boat off the market. If they
-- stopped consuming capacity, every date an admin had closed this way would
-- silently reopen. ADMIN_HOLD therefore counts toward seats exactly like
-- CONFIRMED; only RESERVED (unexpired), CONFIRMED and ADMIN_HOLD do.

BEGIN;

-- Everything already paid for is CONFIRMED. These predate reservations
-- entirely: the row only ever existed because the webhook had seen order.paid,
-- so there is no such thing as a historical RESERVED booking.
UPDATE "Booking"
   SET "status" = 'CONFIRMED'
 WHERE "status" IS NULL
   AND upper(regexp_replace(description, '[^A-Za-z]', '', 'g')) = 'ONLINEPAYMENT';

UPDATE "Booking"
   SET "status" = 'ADMIN_HOLD'
 WHERE "status" IS NULL;

-- Historical rows were all settled, so a paid total is knowable and worth
-- keeping: it is what the webhook compares against on every future booking.
--
-- UNITS. `quotedTotalPaise` is PAISE — confirm-paid-booking.ts compares it
-- directly against Razorpay's `amount_paid`, which is paise. `Payments.totalAmount`
-- is RUPEES, and an earlier version of this statement copied one into the other
-- unconverted, leaving every backfilled booking understated 100x. That is not
-- cosmetic: it arms a false `amountMismatch` alert on any redelivered or
-- replayed webhook for a historical booking.
--
-- SOURCE. Razorpay's own `amount_paid` is preferred over `totalAmount * 100`,
-- because `Payments.totalAmount` is an integer column and a fractional rupee was
-- TRUNCATED into it: an order paid at 477750 paise is stored as 4777, so
-- `* 100` reconstructs 477700 and loses fifty paise. Measured on the
-- 2026-08-30 production dump: 1780 settled bookings, of which 1603 are whole
-- rupees (where the two sources agree) and 177 carry a fractional rupee (where
-- only the Razorpay figure is exact). The payload is the primary source and the
-- rupee column is the fallback for rows that never had a webhook event.
--
-- A correlated scalar subquery rather than a joined CTE: the fallback has to
-- fire for bookings that have NO Events row at all (anything taken over the
-- counter), and a LEFT JOIN in an UPDATE ... FROM cannot reference the update
-- target in its ON clause, so those rows would simply never be updated.
--
-- LIMIT 1 over (createdAt, id) because a booking can have more than one Events
-- row -- a redelivery, or an `order.paid` alongside an ignored event type. The
-- earliest is the delivery that actually created the booking.
UPDATE "Booking" b
   SET "quotedTotalPaise" = COALESCE(
         (SELECT (e.payload->'order'->'entity'->>'amount_paid')::bigint
            FROM "Events" e
           WHERE e."bookingId" = b.id
             AND e.payload->'order'->'entity'->>'amount_paid' IS NOT NULL
           ORDER BY e."createdAt", e.id
           LIMIT 1),
         p."totalAmount" * 100)
  FROM "Payments" p
 WHERE p.id = b."paymentsId"
   AND b."quotedTotalPaise" IS NULL;

COMMIT;

\echo ''
\echo '=== quotedTotalPaise vs Razorpay amount_paid (mismatches MUST BE 0) ==='
SELECT count(*) AS checked,
       count(*) FILTER (WHERE b."quotedTotalPaise"
              <> (e.payload->'order'->'entity'->>'amount_paid')::bigint) AS mismatched_MUST_BE_0
FROM "Booking" b
JOIN "Events" e ON e."bookingId" = b.id
WHERE b."quotedTotalPaise" IS NOT NULL
  AND e.payload->'order'->'entity'->>'amount_paid' IS NOT NULL;

\echo ''
\echo '=== Classification result ==='
\echo '-- Production expectation: CONFIRMED 1712, ADMIN_HOLD 137, no NULLs.'
SELECT COALESCE("status"::text, '(NULL - MUST BE 0)') AS status,
       count(*)                                       AS bookings,
       sum("numOfAdults" + "numOfChildren" + "numOfBaby") AS seats
FROM "Booking"
GROUP BY 1
ORDER BY 2 DESC;

\echo ''
\echo '=== Every distinct description that became ADMIN_HOLD ==='
\echo '-- REVIEW THIS BY HAND. Anything here that is a genuine customer booking'
\echo '-- with a chatty description was misclassified and must be corrected'
\echo '-- before 006_contract.sql, because ADMIN_HOLD keeps its seats off sale.'
SELECT description, count(*) AS rows,
       sum("numOfAdults" + "numOfChildren" + "numOfBaby") AS seats_held
FROM "Booking"
WHERE "status" = 'ADMIN_HOLD'
GROUP BY 1
ORDER BY 2 DESC;
