-- quarantine.sql — classify and (optionally) remove test rows, with a journal
-- that is sufficient to put every one of them back.
--
-- Driven by scripts/prod-audit.sh. Requires two psql variables:
--   :run_id    text, identifies this run in the journal
--   :apply_h1  on/off, actually delete the H1 set
--   :apply_h11 on/off, actually delete rehearsal artefacts
--
-- ONLY ever run against a restored copy. Nothing here should touch production:
-- the classification is a judgement call and the journal lives in the same
-- database as the rows it describes.

-- to_jsonb() renders timestamptz in the SESSION zone. Pinning UTC makes the
-- journal byte-stable across runs and makes jsonb_populate_record round-trip
-- exactly on revert.
SET TIME ZONE 'UTC';

-- The journal lives in its own schema, NOT public — same reasoning as
-- migrate.sh's `minar` ledger. `prisma db push` and `prisma migrate diff`
-- reconcile `public` against schema.prisma and drop what they do not recognise,
-- so a journal in public would be deleted by the next migration: the record of
-- the deletion, deleted.
CREATE SCHEMA IF NOT EXISTS quarantine;

CREATE TABLE IF NOT EXISTS quarantine.journal (
  seq        bigserial PRIMARY KEY,
  run_id     text        NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- 'fk_null' records a link an ON DELETE SET NULL is about to clear. Without it
  -- the revert would restore the row but not what pointed at it.
  kind       text        NOT NULL DEFAULT 'delete' CHECK (kind IN ('delete','fk_null')),
  table_name text        NOT NULL,
  pk         jsonb       NOT NULL,
  "row"      jsonb       NOT NULL,      -- the WHOLE row, so revert needs no column list
  heuristic  text        NOT NULL,
  confidence text        NOT NULL CHECK (confidence IN ('SAFE','NEEDS-REVIEW','FORBIDDEN'))
);
CREATE INDEX IF NOT EXISTS journal_run_idx ON quarantine.journal (run_id, seq);

-- ===================================================================== REPORT
\echo ''
\echo '=== quarantine classification ==='

\echo ''
\echo '--- H1 SAFE: explicit test identity, zero bookings (the default delete set) ---'
SELECT u.id, u.name, u.email, u.contact
FROM "User" u
WHERE (lower(u.name)  ~ '^(test|teat|dummy|asdf|qwert)'
    OR lower(u.email) ~ '^(test|dummy)|@(test|rest|mail)\.(com|cm)$|@moondyal\.com$')
  AND NOT EXISTS (SELECT 1 FROM "Booking" b WHERE b."userId" = u.id)
ORDER BY u.name;

\echo ''
\echo '--- H2 NEEDS-REVIEW: abandoned checkouts (report only, never deleted) ---'
-- This is the answer to "4659 users but only 1932 bookings": a User row is
-- minted per checkout ATTEMPT. These are real prospects' names, emails and phone
-- numbers, and some share an address with someone who did go on to book.
-- Deleting them is a product decision, not a cleanup.
SELECT
  count(*)                                                                AS abandoned_users,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "Events" e
                     WHERE e.payload::text LIKE '%'||u.id||'%'))          AS reached_an_order,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM "User" u2 JOIN "Booking" b2 ON b2."userId"=u2.id
                     WHERE lower(u2.email) = lower(u.email)))             AS email_also_booked
FROM "User" u
WHERE NOT EXISTS (SELECT 1 FROM "Booking" b WHERE b."userId" = u.id);

\echo ''
\echo '--- H3 FORBIDDEN: duplicate User rows (dedup is a REPOINT, not a delete) ---'
SELECT count(*) AS duplicate_groups, sum(n) AS rows_in_groups, sum(n)-count(*) AS removable_if_deduped
FROM (SELECT count(*) AS n FROM "User"
      GROUP BY lower(name), lower(email), contact HAVING count(*) > 1) d;

\echo ''
\echo '--- H4: Razorpay TEST-MODE artefacts ---'
-- The premise needs checking rather than assuming: the stored payload carries no
-- key id at all, and order_/pay_ ids are shape-identical in test and live. The
-- only mode discriminator present is notes.Mode. Report "no evidence" loudly
-- rather than silently finding zero.
SELECT
  count(*) FILTER (WHERE payload::text LIKE '%rzp_test_%')                     AS payloads_naming_a_test_key,
  count(*) FILTER (WHERE payload::text LIKE '%rzp_live_%')                     AS payloads_naming_a_live_key,
  count(*) FILTER (WHERE payload->'order'->'entity'->'notes'->>'Mode' = 'production') AS notes_mode_production,
  count(*) FILTER (WHERE payload->'order'->'entity'->'notes'->>'Mode' IS NOT NULL
                     AND payload->'order'->'entity'->'notes'->>'Mode' <> 'production') AS notes_mode_other
FROM "Events";

\echo ''
\echo '--- H5 FORBIDDEN: zero / trivial payments (correct them, do not delete) ---'
SELECT id, "totalAmount", "modeOfPayment", "createdAt"
FROM "Payments" WHERE "totalAmount" <= 1 ORDER BY "totalAmount", "createdAt";

\echo ''
\echo '--- H7 REPORT: modeOfPayment data quality ---'
SELECT "modeOfPayment", count(*) FROM "Payments" GROUP BY 1 ORDER BY 2 DESC;

\echo ''
\echo '--- H11 SAFE: prior-rehearsal artefacts ---'
-- rehearse.sh (2026-08-decouple-slots) inserts probe rows with non-cuid ids.
-- Their presence means a rehearsal ran against THIS copy, so the right response
-- is to re-clone, not merely to delete them.
SELECT id, day, "scheduleStatus" FROM "Schedule"
WHERE id !~ '^c[a-z0-9]{24}$' ORDER BY day;

\echo ''
\echo '--- H12/H13 REPORT: contact data quality on REAL bookings ---'
SELECT
  (SELECT count(*) FROM "User" WHERE contact IS NULL OR contact = '')  AS users_no_phone,
  (SELECT count(*) FROM "User" WHERE email IS NULL OR email = '')      AS users_no_email,
  (SELECT count(*) FROM "Booking" b JOIN "User" u ON u.id=b."userId"
    WHERE lower(u.email) IN ('abc@gmail.com','test@test.com'))         AS bookings_on_placeholder_email;

-- ====================================================================== APPLY
-- One statement does the delete AND the journal, so there is no window in which
-- a row is gone but unrecorded. A data-modifying CTE is the only construct that
-- gives that; DELETE-then-INSERT does not.
--
-- Booking_userId_fkey is ON DELETE RESTRICT, so a predicate that accidentally
-- catches a user with a booking ABORTS with 23503 rather than cascading. The
-- NOT EXISTS is belt; the foreign key is braces.

\if :apply_h1
\echo ''
\echo '>>> APPLYING H1 (delete + journal)'
WITH doomed AS (
  SELECT u.id
  FROM "User" u
  WHERE (lower(u.name)  ~ '^(test|teat|dummy|asdf|qwert)'
      OR lower(u.email) ~ '^(test|dummy)|@(test|rest|mail)\.(com|cm)$|@moondyal\.com$')
    AND NOT EXISTS (SELECT 1 FROM "Booking" b WHERE b."userId" = u.id)
),
gone AS (
  DELETE FROM "User" u USING doomed d WHERE u.id = d.id
  RETURNING to_jsonb(u) AS r
)
INSERT INTO quarantine.journal (run_id, table_name, pk, "row", heuristic, confidence)
SELECT :'run_id', 'User', jsonb_build_object('id', r->>'id'), r,
       'user.explicit-test-identity', 'SAFE'
FROM gone;
\endif

\if :apply_h11
\echo ''
\echo '>>> APPLYING H11 (delete + journal)'
-- Journal the FK links first: Events.bookingId is ON DELETE SET NULL, so those
-- mutations would otherwise happen invisibly and the revert could not undo them.
WITH victims AS (
  SELECT b.id FROM "Booking" b JOIN "Schedule" s ON s.id = b."scheduleId"
   WHERE s.id !~ '^c[a-z0-9]{24}$'
)
INSERT INTO quarantine.journal (run_id, kind, table_name, pk, "row", heuristic, confidence)
SELECT :'run_id', 'fk_null', 'Events',
       jsonb_build_object('id', e.id),
       jsonb_build_object('id', e.id, 'bookingId', e."bookingId"),
       'cascade.events-bookingid-set-null', 'SAFE'
FROM "Events" e WHERE e."bookingId" IN (SELECT id FROM victims);

WITH gone AS (
  DELETE FROM "Schedule" s WHERE s.id !~ '^c[a-z0-9]{24}$'
  RETURNING to_jsonb(s) AS r
)
INSERT INTO quarantine.journal (run_id, table_name, pk, "row", heuristic, confidence)
SELECT :'run_id', 'Schedule', jsonb_build_object('id', r->>'id'), r,
       'schedule.rehearsal-artefact', 'SAFE'
FROM gone;
\endif

\echo ''
\echo '--- journal for this run ---'
SELECT heuristic, confidence, kind, count(*)
FROM quarantine.journal WHERE run_id = :'run_id'
GROUP BY 1,2,3 ORDER BY 1;
