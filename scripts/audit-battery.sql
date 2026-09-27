-- audit-battery.sql — read-only invariants and anomaly detectors for a MIGRATED
-- database (post 2026-08-tz and post 2026-08-decouple-slots).
--
-- Run by scripts/prod-audit.sh against the restored production copy, but safe to
-- point at production itself: every statement is a SELECT.
--
--   docker exec -i minar-postgres psql -X -U myuser -d prodcopy -f - < scripts/audit-battery.sql
--
-- Sections marked GATE must hold; sections marked REPORT are for a human.
--
-- NOTE: prisma/sql/2026-08-tz/002_verify.sql covers the tz-stage invariants and
-- is run separately. Do not duplicate it here — but do read its §2 caveat: the
-- "BLOCKED schedules that acquired an instant — REQUIRE 0" invariant INVERTS
-- once 2026-08-decouple-slots/003_backfill_closures.sql runs, because a closure
-- is then a real window over [startsAt, endsAt) and MUST have instants. Post
-- chain that number equals the closure count, not zero.

\echo ''
\echo '=== A3 GATE: overlapping schedule pairs (must be 0) ==='
-- Structurally impossible while Schedule_no_overlapping_sailings exists, so a
-- non-zero answer means the EXCLUDE constraint is gone, not that data drifted.
SELECT count(*) AS overlapping_pairs
FROM "Schedule" a
JOIN "Schedule" b
  ON a.id < b.id
 AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)');

\echo ''
\echo '=== A4 GATE: day disagrees with startsAt in IST (must be 0) ==='
-- THE invariant the whole UTC-instants migration exists to enforce: a customer
-- paying for one date and being ticketed for another.
SELECT count(*) AS day_mismatch
FROM "Schedule"
WHERE "startsAt" IS NOT NULL
  AND ("startsAt" AT TIME ZONE 'Asia/Kolkata')::date <> day;

\echo ''
\echo '--- constraints actually present on Schedule ---'
SELECT conname, contype, convalidated
FROM pg_constraint
WHERE conrelid = '"Schedule"'::regclass AND contype IN ('c','x')
ORDER BY conname;

\echo ''
\echo '=== A5 GATE: referential integrity (first five must be 0) ==='
SELECT
 (SELECT count(*) FROM "Booking" b LEFT JOIN "Schedule" s ON s.id=b."scheduleId"
   WHERE s.id IS NULL)                                                      AS booking_no_schedule,
 (SELECT count(*) FROM "Booking" b LEFT JOIN "User" u ON u.id=b."userId"
   WHERE u.id IS NULL)                                                      AS booking_no_user,
 (SELECT count(*) FROM "Booking" b WHERE b."paymentsId" IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM "Payments" p WHERE p.id=b."paymentsId"))  AS booking_dangling_payment,
 (SELECT count(*) FROM "Events" e WHERE e."bookingId" IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM "Booking" b WHERE b.id=e."bookingId"))    AS event_dangling_booking,
 (SELECT count(*) FROM "Schedule" s WHERE s."packageId" IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM "Package" p WHERE p.id=s."packageId"))    AS schedule_dangling_package,
 -- REPORT. Payments deliberately has no FK back to Booking, so the money record
 -- outlives a booking that an overlap resolution cascaded away.
 (SELECT count(*) FROM "Payments" p
    WHERE NOT EXISTS (SELECT 1 FROM "Booking" b WHERE b."paymentsId"=p.id))  AS orphan_payments_REPORT,
 -- REPORT. A User row is minted per checkout ATTEMPT, not per person.
 (SELECT count(*) FROM "User" u
    WHERE NOT EXISTS (SELECT 1 FROM "Booking" b WHERE b."userId"=u.id))      AS users_without_booking_REPORT;

\echo ''
\echo '=== A6 GATE: Booking.status is total (null must be 0) ==='
SELECT
  count(*)                                        AS bookings,
  count(*) FILTER (WHERE status IS NULL)          AS status_null_MUST_BE_0,
  count(*) FILTER (WHERE status = 'CONFIRMED')    AS confirmed,
  count(*) FILTER (WHERE status = 'ADMIN_HOLD')   AS admin_hold,
  count(*) FILTER (WHERE status = 'RESERVED')     AS reserved,
  count(*) FILTER (WHERE status = 'EXPIRED')      AS expired
FROM "Booking";

\echo ''
\echo '--- A6b: the classifier cross-checked against id provenance ---'
-- Independent of the description string entirely. Webhook-created bookings carry
-- a 24-char nanoid from notes.bookingId; admin hold-outs are cuid-shaped. If the
-- two ever disagree, 004_backfill_booking_status.sql mis-classified something.
SELECT (b.id ~ '^c[a-z0-9]{24}$') AS cuid_shaped, b.status, count(*)
FROM "Booking" b GROUP BY 1,2 ORDER BY 1,2;

\echo ''
\echo '--- A6c REPORT: what the ADMIN_HOLD rows actually say ---'
-- 13 spellings of CLOSED/BLOCKED/DUMMY. These consume seats exactly like
-- CONFIRMED; deleting them would silently reopen every date an admin closed.
SELECT description, count(*) AS rows,
       sum("numOfAdults"+"numOfChildren"+"numOfBaby") AS seats_held
FROM "Booking" WHERE status='ADMIN_HOLD' GROUP BY 1 ORDER BY 2 DESC;

\echo ''
\echo '=== A7 GATE: duplicate Events.eventId (must be 0) ==='
SELECT
  (SELECT count(*) FROM (SELECT "eventId" FROM "Events" GROUP BY 1 HAVING count(*)>1) d)
    AS duplicated_event_ids,
  (SELECT count(*) FROM pg_constraint
    WHERE conrelid='"Events"'::regclass AND conname='Events_eventId_key')
    AS unique_index_present_MUST_BE_1;

\echo ''
\echo '=== A8: quotedTotalPaise vs Razorpay amount_paid  (UNITS) ==='
-- Payments.totalAmount is in RUPEES. quotedTotalPaise is, by its name and by
-- confirm-paid-booking.ts:163, in PAISE. If the backfill copied one into the
-- other without *100, every historical booking is understated 100x and any
-- replayed webhook raises a false amountMismatch alert.
--   PASS: correct = checked, off_by_100x = 0.
SELECT count(*) AS checked,
       count(*) FILTER (WHERE b."quotedTotalPaise"
              = (e.payload->'order'->'entity'->>'amount_paid')::bigint)      AS correct,
       count(*) FILTER (WHERE b."quotedTotalPaise"*100
              = (e.payload->'order'->'entity'->>'amount_paid')::bigint)      AS off_by_100x
FROM "Booking" b
JOIN "Events" e ON e."bookingId" = b.id
WHERE b."quotedTotalPaise" IS NOT NULL
  AND e.payload->'order'->'entity'->>'amount_paid' IS NOT NULL;

\echo ''
\echo '=== A9 GATE: bookings on a schedule with no departure (must be 0) ==='
SELECT count(*) AS bookings_without_departure
FROM "Booking" b JOIN "Schedule" s ON s.id=b."scheduleId"
WHERE s."startsAt" IS NULL OR s."endsAt" IS NULL;

\echo ''
\echo '=== A10: IST day vs UTC day disagreement ==='
-- The two Schedule columns are a GATE (0): every sailing today lies inside
-- 09:00-22:00 IST, well clear of the 05:30 IST boundary. A non-zero answer is
-- the canary for a future early-morning departure whose `day` would disagree.
--
-- The two createdAt columns are REPORT and WILL be non-zero: any checkout
-- between 00:00 and 05:30 IST falls on the PREVIOUS UTC day. That number is
-- exactly how many rows a naive `createdAt::date` gets wrong, which is why every
-- "bookings per day" report must group AT TIME ZONE 'Asia/Kolkata'.
SELECT
 (SELECT count(*) FROM "Schedule" WHERE "startsAt" IS NOT NULL
    AND ("startsAt" AT TIME ZONE 'Asia/Kolkata')::date
     <> ("startsAt" AT TIME ZONE 'UTC')::date)            AS schedule_start_splits_GATE,
 -- REPORT, not a gate. endsAt is EXCLUSIVE, so a sailing or closure ending at
 -- exactly IST midnight legitimately lands on the next IST day while still being
 -- 18:30 UTC of the previous one. The 2026-08-30 dump has exactly one such row:
 -- an EXCLUSIVE charter 22:00-00:00 IST on 2025-11-23. A11 below is the real
 -- check -- it steps back one microsecond first, so midnight ends do not trip it.
 (SELECT count(*) FROM "Schedule" WHERE "endsAt" IS NOT NULL
    AND ("endsAt" AT TIME ZONE 'Asia/Kolkata')::date
     <> ("endsAt" AT TIME ZONE 'UTC')::date)              AS schedule_end_splits_REPORT,
 (SELECT count(*) FROM "Booking"
    WHERE ("createdAt" AT TIME ZONE 'Asia/Kolkata')::date
       <> ("createdAt" AT TIME ZONE 'UTC')::date)         AS booking_created_splits_REPORT,
 (SELECT count(*) FROM "Payments"
    WHERE ("createdAt" AT TIME ZONE 'Asia/Kolkata')::date
       <> ("createdAt" AT TIME ZONE 'UTC')::date)         AS payment_created_splits_REPORT;

\echo ''
\echo '=== A11 GATE: sailings that end on a different IST day than they start ==='
-- The direct detector for the phantom-sailing class. A 960-minute row here means
-- the second backfill pass did not carry the typo fix.
-- (endsAt is exclusive, so step back one microsecond before taking its day.)
SELECT s.id, s.day, p.title,
       to_char(s."startsAt" AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI') AS starts_ist,
       to_char(s."endsAt"   AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI') AS ends_ist,
       (EXTRACT(EPOCH FROM (s."endsAt"-s."startsAt"))/60)::int AS minutes
FROM "Schedule" s LEFT JOIN "Package" p ON p.id=s."packageId"
WHERE s."startsAt" IS NOT NULL
  AND ((s."endsAt" - interval '1 microsecond') AT TIME ZONE 'Asia/Kolkata')::date <> s.day
ORDER BY s.day;

\echo ''
\echo '=== A12 REPORT: RESERVED holds that lapsed and were never swept ==='
-- Expiry is evaluated lazily at read time and nothing sweeps it, so a stale hold
-- silently consumes seats until some read happens to notice.
SELECT b.id, b.status, b."holdExpiresAt", s.day, s."endsAt",
       age(now(), s."endsAt") AS how_stale,
       b."numOfAdults"+b."numOfChildren"+b."numOfBaby" AS seats
FROM "Booking" b JOIN "Schedule" s ON s.id=b."scheduleId"
WHERE b.status='RESERVED'
  AND (s."endsAt" < now() OR b."holdExpiresAt" < now())
ORDER BY s."endsAt";

\echo ''
\echo '=== A13 REPORT: schedules booked past the seat cap ==='
SELECT s.id, s.day, p.title,
       sum(b."numOfAdults"+b."numOfChildren"+b."numOfBaby") AS seats,
       (SELECT "maxBoatSeat" FROM "BookingConfig" LIMIT 1)  AS cap
FROM "Schedule" s
JOIN "Booking" b ON b."scheduleId"=s.id
LEFT JOIN "Package" p ON p.id=s."packageId"
WHERE b.status IN ('CONFIRMED','ADMIN_HOLD')
GROUP BY 1,2,3
HAVING sum(b."numOfAdults"+b."numOfChildren"+b."numOfBaby")
     > (SELECT "maxBoatSeat" FROM "BookingConfig" LIMIT 1)
ORDER BY 4 DESC;

\echo ''
\echo '=== A14 REPORT: webhook deliveries that never completed ==='
-- THE highest-value output of this battery. A row with status <> SUCCESS and no
-- bookingId may be a customer who paid and never got a booking — route.ts:36-40
-- describes exactly this failure ("Razorpay retried into the void and gave up")
-- and nothing watches for it.
SELECT id, "eventId", status, "FailedCount", "createdAt",
       payload->'order'->'entity'->>'id'          AS order_id,
       payload->'order'->'entity'->>'amount_paid' AS paise,
       payload->'payment'->'entity'->>'contact'   AS contact
FROM "Events"
WHERE status <> 'SUCCESS' OR "bookingId" IS NULL
ORDER BY "createdAt";

\echo ''
\echo '=== A15 REPORT: closure coverage ==='
SELECT count(*)                                                        AS closure_rows,
       count(DISTINCT day)                                             AS days_with_a_closure,
       min((EXTRACT(EPOCH FROM ("endsAt"-"startsAt"))/60)::int)         AS shortest_min,
       max((EXTRACT(EPOCH FROM ("endsAt"-"startsAt"))/60)::int)         AS longest_min,
       count(*) FILTER (WHERE EXTRACT(EPOCH FROM ("endsAt"-"startsAt"))/60 = 1440) AS whole_day
FROM "Schedule" WHERE "scheduleStatus" = 'BLOCKED';
