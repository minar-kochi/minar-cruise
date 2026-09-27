-- Bookings that may have been attached to the wrong Schedule.
--
-- Run with:  docker exec -i minar-postgres psql -U myuser -d myapp -f - < scripts/audit-mismatched-bookings.sql
-- (or paste into `make db-psql`). Read-only.
--
-- Requires a database that has been through 2026-08-tz and
-- 2026-08-decouple-slots — it reads `Schedule.startsAt`/`endsAt`. On a database
-- still carrying `schedulePackage` and `fromTime`, run `bash prisma/sql/migrate.sh`
-- first; that is the direction everything is moving and there is no reason to
-- keep a second, slot-shaped copy of this query alive behind it.
--
-- WHY THIS IS HEURISTIC AND NOT EXACT
-- ------------------------------------
-- The customer's chosen date is NOT stored anywhere for the affected path.
-- For a `schedule.existing` order the Razorpay notes record
--   scheduledDate: format(schedule.day, "dd-MM-yyyy")
-- i.e. the day of the schedule the server ALREADY resolved — not the
-- `selectedScheduleDate` the customer submitted. So on exactly the orders that
-- went wrong, the note agrees with Schedule.day by construction and the
-- mismatch is invisible. (Only `schedule.create` orders carry the customer's own
-- date in `notes.date`, and that path re-resolves by date in the webhook, so it
-- was never affected.)
--
-- What follows therefore looks for the *shapes* the bug produces rather than
-- proving intent. Flag A is conclusive; flag B needs human review.
--
--
-- WHAT REPLACED THE `slot` COLUMN
-- --------------------------------
-- This report used to select `Schedule.schedulePackage` — the five-value slot
-- enum (BREAKFAST/LUNCH/SUNSET/DINNER/CUSTOM) — to say WHICH sailing of the day
-- a booking landed on. 2026-08-decouple-slots/006_contract.sql drops that column,
-- so against any migrated database this died with 42703 and the audit was simply
-- unusable — including against production once the migration lands there.
--
-- A sailing's identity is now the instant it departs, so the replacement is the
-- departure rendered in IST. That is strictly better for this report than the
-- enum was: the enum could not distinguish two sailings that now legitimately
-- share a slot (allowing exactly that is what the migration was FOR), whereas
-- `17:30` and `20:00` always name different rows. The package title is kept
-- beside it because "the 17:30" is only unambiguous once you know which cruise.
--
-- Asia/Kolkata is not a display preference here. `Schedule.day` is the IST
-- calendar day of `startsAt` — the database asserts it, in
-- `Schedule_day_matches_startsAt` — so every comparison against `day` has to be
-- made in IST or it is comparing two different calendars.
--
--
-- WHY EVERY DATE BELOW SAYS `AT TIME ZONE 'Asia/Kolkata'`
-- -------------------------------------------------------
-- `Booking.createdAt` is `timestamptz` since 2026-08-tz/003. A bare
-- `b."createdAt"::date` therefore renders in the SESSION's TimeZone, so the same
-- query returns different flags depending on who runs it: under TimeZone=UTC
-- every booking taken between 18:30 and 24:00 IST reports the PREVIOUS day, and
-- a genuine same-day booking (flag B) silently becomes "schedule already in the
-- past" (flag A) — a false conclusive. Stating the zone makes the answer the
-- same from any laptop, the same reasoning as the USING clauses in 003.

SELECT
  b.id                                                        AS booking_id,
  u.name                                                      AS customer,
  u.email,
  u.contact,
  to_char(b."createdAt" AT TIME ZONE 'Asia/Kolkata',
          'YYYY-MM-DD HH24:MI')                               AS booked_at_ist,
  s.day                                                       AS sailed_on,
  -- Was `s."schedulePackage"`. Same job: which sailing of that day this booking
  -- was attached to. A closure has no package, hence the coalesce on title.
  to_char(s."startsAt" AT TIME ZONE 'Asia/Kolkata', 'HH24:MI')
    || '-' ||
  to_char(s."endsAt"   AT TIME ZONE 'Asia/Kolkata', 'HH24:MI')             AS departs_ist,
  coalesce(p.title, '(closure - no package)')                 AS package,
  (s.day - (b."createdAt" AT TIME ZONE 'Asia/Kolkata')::date) AS days_ahead,
  e.payload -> 'order' -> 'entity' ->> 'id'                   AS razorpay_order_id,
  CASE
    -- A. Conclusive: attached to a schedule that had already sailed when the
    --    booking was made. No legitimate flow can produce this — the lead-time
    --    gate rejects past dates. This is the stale-scheduleId defect.
    WHEN s.day < (b."createdAt" AT TIME ZONE 'Asia/Kolkata')::date
      THEN 'A: schedule already in the past'
    -- B. Suspicious: booked for the same day it was created. This is the
    --    signature of the carried-over-date defect, where the form silently
    --    submitted `today` while showing a future date. Genuine same-day
    --    bookings also land here, so check each against the customer's emails
    --    before contacting them.
    WHEN s.day = (b."createdAt" AT TIME ZONE 'Asia/Kolkata')::date
      THEN 'B: same-day, needs review'
  END                                                         AS flag
FROM "Booking" b
JOIN "Schedule" s ON s.id = b."scheduleId"
LEFT JOIN "Package" p ON p.id = s."packageId"
LEFT JOIN "User" u ON u.id = b."userId"
LEFT JOIN "Events" e ON e."bookingId" = b.id
WHERE s.day <= (b."createdAt" AT TIME ZONE 'Asia/Kolkata')::date
ORDER BY
  CASE WHEN s.day < (b."createdAt" AT TIME ZONE 'Asia/Kolkata')::date THEN 0 ELSE 1 END,
  b."createdAt" DESC;
