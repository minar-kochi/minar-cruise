-- 002_resolve_known_overlaps.sql — hand-decided data corrections, by id.
--
-- Same pattern (and same reason) as 2026-08-tz/002_resolve_known_typos.sql:
-- rows a mechanical rule must not guess at, resolved explicitly and idempotently.
--
--   docker exec -i minar-postgres psql -U myuser -d myapp -v ON_ERROR_STOP=1 \
--     -f - < prisma/sql/2026-08-decouple-slots/002_resolve_known_overlaps.sql
--
-- On dev / minar_test this is a NO-OP: the ids are production cuids and simply
-- match nothing. Safe and expected.
--
--
-- ## Why this file exists
--
-- 006_contract.sql re-adds `Schedule_no_overlapping_sailings` with a wider
-- WHERE. An exclusion constraint is VALIDATED against existing rows when added,
-- so any overlapping pair aborts the migration.
--
-- Production has three such pairs (audited 2026-08-27, all historical, none in
-- the future). This is also why 2026-08-schedule-overlap/001 was never able to
-- reach production — it would have failed identically. It built cleanly on dev
-- and minar_test only because seeded data is clean.
--
--
-- ## The pairs, and what happens to each
--
-- The audit found three. A FOURTH only appears once 2026-08-tz's typo fix
-- actually reaches its instants — see "The pair that was not in the audit".
--
--   2025-11-23  Exlusive Packages            10:00-12:00   0 bookings, ZERO paid
--               Special 4 Hours Lunch Cruise 11:00-15:00   2 bookings
--     -> DELETE the Exclusive row. It is an abandoned admin artifact
--        (isTimeOverridden = true, no bookings, no payments).
--
--   2026-05-31  Custom Packages              17:30-21:30   0 bookings, ZERO paid
--               Sunset cruise                17:30-19:30   9 bookings
--     -> DELETE the Custom row. Same shape: overridden, empty, never sold.
--
--   2026-05-03  Sunset cruise                17:30-19:30   4 bookings, 150 seats
--               Sunset with Dinner cruise    17:30-20:30   7 bookings,  26 seats
--     -> DELETE BOTH. Owner decision, 2026-08-27. See below.
--
--   2025-11-13  Exlusive Packages            (the typo row) vs Sunset cruise
--     -> NOT a data decision. It dissolves once the tz backfill is re-run after
--        the typo fix, which is what rehearse.sh step 2b-bis now does.
--
-- Note `Booking.scheduleId` is ON DELETE CASCADE, which is exactly why every
-- delete below is guarded rather than issued straight: a row whose contents
-- changed between the audit and the migration must abort, not vanish quietly
-- along with someone's paid seat.
--
--
-- ## 2026-05-03 — what the evidence showed, and the decision taken
--
-- This pair was originally left alone and grandfathered by a cutoff in
-- 006_contract.sql, on the reading that "both sides carry real paying
-- customers". Reading the rows in creation order tells a different story:
--
--   2026-02-03 17:45:54Z  Sunset cruise row created; Babu k j books 11 seats in
--                         the same second (the old schedule.create path).
--   2026-03-25 13:06:34Z  Siji books 1 seat.
--   2026-04-15 07:20:32Z  N.KARTHICK books 4 seats.          -- 16 seats sold
--   2026-04-15 07:28:02Z  operator creates "Sunset with Dinner cruise", same
--                         evening, 17:30-20:30.
--   2026-04-15 07:28:41Z  operator writes a 134-adult booking onto the Sunset
--                         row, description "BLOCKED".        -- 16 + 134 = 150
--   2026-04-27..05-03     26 seats sell on the dinner cruise.
--
-- 150 is exactly `BookingConfig.maxBoatSeat`. Those two writes are 39 seconds
-- apart. This is not two boats on one river: it is a ONE-EVENING SUBSTITUTION,
-- and the 134-seat "BLOCKED" booking is the old model's only way to say "stop
-- selling this slot" — the very artifact closures replace. (The plain Sunset
-- cruise ran 102 more times after this date, so nothing was discontinued.)
--
-- The site owner's decision on 2026-08-27, with the consequences stated, was to
-- DELETE THE WHOLE EVENING: both 17:30 rows, cascading all 11 bookings and 10
-- paying parties (~Rs 46,987). The 11:00-15:00 lunch cruise that day is NOT
-- touched.
--
-- `Payments` has no foreign key back to `Booking`, so the payment rows survive
-- as orphans and the money record is retained — production already carries 42
-- such orphans, so this is the existing shape, not a new one.
--
-- Deleting rather than grandfathering is what lets 006_contract.sql enforce the
-- overlap constraint GLOBALLY, with no date baked into the schema.
--
-- ORDERING: this must stay ahead of 004_backfill_booking_status.sql, which
-- classifies on `Booking.description` ("normalised <> ONLINEPAYMENT ->
-- ADMIN_HOLD"). Nothing here writes `description` — stamping provenance there
-- would silently reclassify CONFIRMED rows as ADMIN_HOLD. The provenance is
-- this comment and the \echo output below.

BEGIN;

DO $$
DECLARE
  doomed    text[] := ARRAY[
    'cmgys4m5x0023pf0lizgoj7q2',  -- 2025-11-23 Exlusive Packages 10:00-12:00
    'cmnn4f0qe019ppf0j5sqgk6ge'   -- 2026-05-31 Custom Packages   17:30-21:30
  ];
  sid       text;
  n_bookings bigint;
  n_links    bigint;
  removed    int := 0;
BEGIN
  FOREACH sid IN ARRAY doomed LOOP
    IF NOT EXISTS (SELECT 1 FROM "Schedule" WHERE id = sid) THEN
      RAISE NOTICE 'skip % - not present (already removed, or not this database)', sid;
      CONTINUE;
    END IF;

    SELECT count(*) INTO n_bookings FROM "Booking" WHERE "scheduleId" = sid;
    IF n_bookings > 0 THEN
      RAISE EXCEPTION
        'REFUSING to delete Schedule %: it now has % booking(s). The audit recorded zero. Re-run 000_audit.sql and decide again.',
        sid, n_bookings;
    END IF;

    IF to_regclass('public."BookingLink"') IS NOT NULL THEN
      EXECUTE 'SELECT count(*) FROM "BookingLink" WHERE "scheduleId" = $1'
        INTO n_links USING sid;
      IF n_links > 0 THEN
        RAISE EXCEPTION
          'REFUSING to delete Schedule %: % booking link(s) reference it.', sid, n_links;
      END IF;
    END IF;

    DELETE FROM "Schedule" WHERE id = sid;
    removed := removed + 1;
    RAISE NOTICE 'deleted Schedule % (0 bookings, 0 links)', sid;
  END LOOP;

  RAISE NOTICE '002_resolve_known_overlaps: % empty row(s) removed.', removed;
END $$;

-- ---------------------------------------------------------------------------
-- 2026-05-03 — the whole evening, both 17:30 rows. Owner decision; see header.
--
-- The loop above guards on "still empty", which is the right test for an
-- abandoned artifact and the WRONG one here: these rows are being deleted
-- BECAUSE of what they contain. So the guard is inverted — abort unless each
-- row still matches the audited shape exactly. A booking arriving or vanishing
-- since the audit means the evening is not the one that was decided about.
DO $$
DECLARE
  doomed CONSTANT jsonb := jsonb_build_array(
    -- id, label, expected bookings, expected seats
    jsonb_build_array('cml6w3nhb03j9pf0l2juvufb5', 'Sunset cruise 17:30-19:30',             '4', '150'),
    jsonb_build_array('cmnzqak2t01mtpf0jv9b6d12n', 'Sunset with Dinner cruise 17:30-20:30', '7',  '26')
  );
  entry      jsonb;
  sid        text;
  label      text;
  want_bk    bigint;
  want_seats bigint;
  got_bk     bigint;
  got_seats  bigint;
  n_links    bigint;
  removed    int := 0;
BEGIN
  FOR entry IN SELECT * FROM jsonb_array_elements(doomed) LOOP
    sid        := entry->>0;
    label      := entry->>1;
    want_bk    := (entry->>2)::bigint;
    want_seats := (entry->>3)::bigint;

    IF NOT EXISTS (SELECT 1 FROM "Schedule" WHERE id = sid) THEN
      RAISE NOTICE 'skip % (%) - not present (already removed, or not this database)', sid, label;
      CONTINUE;
    END IF;

    SELECT count(*),
           coalesce(sum("numOfAdults" + "numOfChildren" + "numOfBaby"), 0)
      INTO got_bk, got_seats
      FROM "Booking" WHERE "scheduleId" = sid;

    IF got_bk <> want_bk OR got_seats <> want_seats THEN
      RAISE EXCEPTION
        'REFUSING to delete Schedule % (%): it now has % booking(s)/% seat(s); the audit recorded %/%. Re-run 000_audit.sql and decide again.',
        sid, label, got_bk, got_seats, want_bk, want_seats;
    END IF;

    IF to_regclass('public."BookingLink"') IS NOT NULL THEN
      EXECUTE 'SELECT count(*) FROM "BookingLink" WHERE "scheduleId" = $1'
        INTO n_links USING sid;
      IF n_links > 0 THEN
        RAISE EXCEPTION
          'REFUSING to delete Schedule % (%): % booking link(s) reference it.', sid, label, n_links;
      END IF;
    END IF;

    -- Cascades the bookings. Payments rows are NOT cascaded (no FK back), so
    -- the money record survives as an orphan, deliberately.
    DELETE FROM "Schedule" WHERE id = sid;
    removed := removed + 1;
    RAISE NOTICE 'deleted Schedule % (%) - % booking(s), % seat(s)', sid, label, got_bk, got_seats;
  END LOOP;

  RAISE NOTICE '002_resolve_known_overlaps: % row(s) removed for 2026-05-03.', removed;
END $$;

COMMIT;

\echo ''
\echo '=== 2026-05-03 after the deletion (expect only the 11:00-15:00 lunch cruise) ==='
SELECT s.id, p.title,
       (s."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS starts_ist,
       (s."endsAt"   AT TIME ZONE 'Asia/Kolkata')::time AS ends_ist,
       (SELECT count(*) FROM "Booking" b WHERE b."scheduleId" = s.id) AS bookings
FROM "Schedule" s LEFT JOIN "Package" p ON p.id = s."packageId"
WHERE s.day = DATE '2026-05-03'
ORDER BY s."startsAt";

\echo ''
\echo '=== Remaining overlapping pairs (expect ZERO) ==='
\echo '-- 006_contract.sql enforces the overlap constraint GLOBALLY - there is no'
\echo '-- grandfather cutoff any more. ANY row appearing here WILL abort it.'
\echo '-- If 2025-11-13 shows up, the tz backfill was not re-run after the typo'
\echo '-- fix (rehearse.sh step 2b-bis); that is a procedure bug, not a data one.'
SELECT a.day,
       pa.title AS package_a, (a."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS a_from,
       pb.title AS package_b, (b."startsAt" AT TIME ZONE 'Asia/Kolkata')::time AS b_from
FROM "Schedule" a JOIN "Schedule" b
  ON a.id < b.id
 AND tstzrange(a."startsAt", a."endsAt", '[)') && tstzrange(b."startsAt", b."endsAt", '[)')
LEFT JOIN "Package" pa ON pa.id = a."packageId"
LEFT JOIN "Package" pb ON pb.id = b."packageId"
WHERE a."startsAt" IS NOT NULL AND b."startsAt" IS NOT NULL
ORDER BY a.day;
