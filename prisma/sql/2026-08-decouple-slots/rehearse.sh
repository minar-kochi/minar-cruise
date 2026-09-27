#!/usr/bin/env bash
#
# rehearse.sh — run the whole migration chain against a restored production
# dump, from the raw backup to the contracted schema, and assert the result.
#
#   cd minar-cruise && bash prisma/sql/2026-08-decouple-slots/rehearse.sh
#   BACKUP=backup/<ts>/db.sql DB=prodcopy bash .../rehearse.sh
#
# BACKUP defaults to the newest backup/<ts>/ that actually holds a db.sql; DB
# defaults to `prodcopy` and is DROPPED AND RECREATED unconditionally, so pass
# DB=<something else> if another piece of work depends on that copy.
#
# Read-only with respect to the dev and test databases. It creates and destroys
# ONE scratch database and refuses to touch anything else.
#
#
# ## Why the order below is not the file order
#
# The backup predates this branch: no BookingLink / BookingConfig / SiteConfig /
# SiteSectionVisibility / AmenityItem, no startsAt/endsAt, and `timestamp`
# rather than `timestamptz` throughout. So the copy has to be walked forward
# through 2026-08-tz first, then caught up to the branch schema, and only then
# put through this migration.
#
# TWO ORDERING TRAPS, both the same shape — a schema catch-up drops the very
# column the next backfill needs to read:
#
#   1. `prisma db push` / `migrate diff` against the CURRENT schema.prisma would
#      drop `fromTime`/`toTime` before backfill-schedule-instants.ts can parse
#      them. Hence the tz chain runs first, on the old shape.
#
#   2. It would equally drop `schedulePackage` before 003_backfill_closures.sql
#      can read it. Hence the catch-up below diffs against HEAD's schema.prisma
#      — the state this migration starts from, which still has the slot column —
#      and never against the working tree.
#
# And a THIRD trap of the same family — a correction that lands after the step
# that consumed the value:
#
#   3. 2026-08-tz/002_resolve_known_typos.sql fixes `fromTime` strings, but the
#      backfill has already derived instants from the BAD strings, and
#      003_timestamptz then drops the strings. So the backfill MUST run again
#      after the typo fix (it is idempotent). See step 2b-bis.
set -euo pipefail

cd "$(dirname "$0")/../../.."          # -> minar-cruise/

DB="${DB:-prodcopy}"
PGC="minar-postgres"
DEVC="minar-dev"
HERE="prisma/sql/2026-08-decouple-slots"
TZDIR="prisma/sql/2026-08-tz"
URL="postgresql://myuser:mypassword@localhost:5432/${DB}"

red()  { printf '\033[31m%s\033[0m\n' "$*"; }
grn()  { printf '\033[32m%s\033[0m\n' "$*"; }
step() { printf '\n\033[1;36m===== %s =====\033[0m\n' "$*"; }

# ------------------------------------------------------- which dump to use
# Default: the NEWEST backup directory that actually contains a db.sql.
#
# This used to be a hard-coded `backup/2026-08-16_02-19-27/db.sql`, and every
# assertion at the bottom was calibrated to that one file. The day a newer dump
# landed, the rehearsal kept running the OLD one — so it went on passing while
# saying nothing at all about the data the migration would actually meet.
#
# `ls backup | tail -1` is the obvious replacement and it is wrong here, for two
# reasons both visible in backup/ right now:
#   * 2026-08-30_08-26-26/ is EMPTY — a pg_dump that failed and left the
#     timestamped directory behind. It sorts AFTER the good 2026-08-16 dump.
#   * the 2026-09-23 directories hold `pre-contract.sql` safety dumps taken by
#     migrate.sh, not production dumps at all.
# Selecting on the presence of db.sql skips both.
#
# Same expression as scripts/prod-audit.sh uses, deliberately: "which dump is
# current" should have exactly one answer in this repo, not one per script.
if [[ -z "${BACKUP:-}" ]]; then
  BACKUP_DIR="$(find backup -mindepth 2 -maxdepth 2 -name db.sql -exec dirname {} \; 2>/dev/null \
                 | sort | tail -1)"
  [[ -n "$BACKUP_DIR" ]] || { red "No db.sql under backup/. Pass BACKUP=<path/to/db.sql>."; exit 1; }
  BACKUP="$BACKUP_DIR/db.sql"
fi

# ---------------------------------------------------------------- guards
case "$DB" in
  myapp|minar_test|postgres|template0|template1)
    red "REFUSING: '$DB' is not a scratch database."; exit 1;;
esac
[[ "$DB" == *_test ]] && { red "REFUSING: '$DB' looks like the test database."; exit 1; }
[[ -f "$BACKUP" ]]    || { red "No such backup: $BACKUP"; exit 1; }
docker ps --format '{{.Names}}' | grep -qx "$PGC"  || { red "$PGC is not running. cd .orbstack && make up"; exit 1; }
docker ps --format '{{.Names}}' | grep -qx "$DEVC" || { red "$DEVC is not running. cd .orbstack && make up"; exit 1; }

psqlf() { docker exec -i "$PGC" psql -U myuser -d "$DB" -v ON_ERROR_STOP=1 -f - ; }
psqlc() { docker exec    "$PGC" psql -U myuser -d "$DB" -v ON_ERROR_STOP=1 -c "$1"; }
psqlq() { docker exec    "$PGC" psql -U myuser -d "$DB" -tAc "$1"; }

TMPDIR_REL=".rehearsal-tmp"
# Keep the reports (audit/verify/contract output) for inspection; drop only the
# generated schema + catch-up SQL, which are derivable and just clutter.
cleanup() { rm -f "$TMPDIR_REL/pre.prisma"; }
trap cleanup EXIT
mkdir -p "$TMPDIR_REL"

# ------------------------------------------------------- 1. restore
step "1. Recreating $DB from $BACKUP"
docker exec "$PGC" psql -U myuser -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\";" -c "CREATE DATABASE \"$DB\" OWNER myuser;"
# The custom-format db.dump is pg_dump 18 and will NOT restore into this PG16;
# the plain .sql is the one that works.
docker exec -i "$PGC" psql -U myuser -d "$DB" -q >/dev/null < "$BACKUP"
grn "restored: $(psqlq 'SELECT count(*) FROM "Schedule"') schedules, $(psqlq 'SELECT count(*) FROM "Booking"') bookings"

# ---- baseline for the assertions in step 5 --------------------------------
# Taken HERE, on the restored-but-unmigrated copy, so the expectations below are
# derived from the dump in hand rather than hard-coded to whichever dump someone
# happened to run last. See the commentary above the assertions.
BK_PRE=$(psqlq 'SELECT count(*) FROM "Booking"')
USR_PRE=$(psqlq 'SELECT count(*) FROM "User"')
BLOCKED_PRE=$(psqlq $'SELECT count(*) FROM "Schedule" WHERE "scheduleStatus"=\'BLOCKED\'')
# The set of days that were shut BEFORE the migration, as a comma list. Step 5
# checks that no closure lands on a day that was not already closed — an
# invariant 003_backfill_closures.sql promises in its header ("closures only ever
# shrink against real sailings, never against nothing") and that no literal can
# express. Carried in a shell variable because each psql call is its own session,
# so a TEMP table would not survive, and a real table would show up as drift.
BLOCKED_DAYS_PRE=$(psqlq $'SELECT coalesce(string_agg(d, \',\'), \'\') FROM (SELECT DISTINCT day::text AS d FROM "Schedule" WHERE "scheduleStatus"=\'BLOCKED\') q')
grn "baseline: $BK_PRE bookings, $USR_PRE users, $BLOCKED_PRE BLOCKED rows over $(psqlq $'SELECT count(DISTINCT day) FROM "Schedule" WHERE "scheduleStatus"=\'BLOCKED\'') days"

# ------------------------------------------------------- 2. 2026-08-tz
step "2. 2026-08-tz — split time strings to UTC instants"
psqlf < "$TZDIR/000_preflight.sql" >/dev/null
psqlf < "$TZDIR/001_expand.sql"    >/dev/null
grn "expanded"

# tsx, not SQL, so the app and the migration share one legacy-time parser.
#
# An inline DATABASE_URL wins here: dotenv does not overwrite a key that is
# already set. Re-measured 2026-09-23 on prisma 6.10.1 — the Prisma CLI behaves
# the same way, printing "Environment variables loaded from .env" and then
# resolving the INLINE database, so the warning this comment used to carry (that
# the CLI beats an inline value) no longer holds for this version.
#
# The assertion below stays regardless. Which side wins is a property of a
# dependency, it has changed at least once, and getting it wrong rewrites the DEV
# database. Ask the server instead of trusting the resolution order.
backfill() {
  docker exec --user node -w /workspace/minar-cruise \
    -e DATABASE_URL="$URL" -e DIRECT_URL="$URL" "$DEVC" \
    npx tsx prisma/scripts/backfill-schedule-instants.ts --apply --expect-db="$DB" 2>&1 | tail -6
}

step "2b. backfill-schedule-instants.ts --apply"
ACTUAL=$(docker exec --user node -w /workspace/minar-cruise \
  -e DATABASE_URL="$URL" -e DIRECT_URL="$URL" "$DEVC" \
  npx tsx -e "import {PrismaClient} from '@prisma/client';const d=new PrismaClient();d.\$queryRaw\`SELECT current_database() AS db\`.then(r=>{console.log(r[0].db);process.exit(0)})" 2>/dev/null | tail -1)
[[ "$ACTUAL" == "$DB" ]] || { red "ABORT: tsx would target '$ACTUAL', not '$DB'."; exit 1; }
grn "confirmed tsx targets $ACTUAL"
backfill

psqlf < "$TZDIR/002_resolve_known_typos.sql" >/dev/null

# THE SECOND BACKFILL IS NOT OPTIONAL.
#
# 002_resolve_known_typos.sql corrects `fromTime`/`toTime` STRINGS, but the pass
# above has already written instants from the uncorrected values — so the fix
# reaches the columns 003_timestamptz is about to drop and never reaches
# startsAt/endsAt. The typo file's own header says to re-run; this script did
# not, and the result was a permanent 960-minute phantom sailing on
# cmggbnj850069o90kqaibjw7y (23:00 IST -> 15:00 IST next day) — exactly the
# 16-hour cruise that file exists to prevent.
#
# It survived every guard: 960 < MAX_SAILING_MINUTES (1440), endsAt > startsAt,
# and `day` still agrees with `startsAt` in IST, so all five of 005_verify.sql's
# invariants returned 0 while it overlapped the real 17:30-19:30 Sunset cruise
# that day. The overlap constraint's old grandfather cutoff then hid the overlap
# too. The backfill is idempotent, so this costs a no-op pass on every other row.
step "2b-bis. re-running the backfill so corrected rows get their instants"
backfill

MINUTES=$(psqlq "SELECT EXTRACT(EPOCH FROM (\"endsAt\" - \"startsAt\"))/60
                   FROM \"Schedule\" WHERE id = 'cmggbnj850069o90kqaibjw7y'")
if [[ -n "$MINUTES" && "${MINUTES%%.*}" != "240" ]]; then
  red "ABORT: cmggbnj850069o90kqaibjw7y is ${MINUTES%%.*} minutes, expected 240."
  red "       The typo correction did not reach its instants — is the re-run above still here?"
  exit 1
fi
[[ -n "$MINUTES" ]] && grn "typo row resolved to ${MINUTES%%.*} minutes (11:00-15:00 IST)"

psqlf < "$TZDIR/003_timestamptz.sql"         >/dev/null
psqlf < "$TZDIR/004_contract.sql"            >/dev/null
grn "tz chain complete"

# 2026-08-events-unique also predates this branch on production: `Events.eventId`
# has to be deduped before `db push` can build the UNIQUE index the webhook's
# idempotency depends on. Included so the drift check at the end can actually
# reach empty.
step "2c. 2026-08-events-unique"
psqlf < "prisma/sql/2026-08-events-unique/001_dedupe_event_ids.sql" >/dev/null
grn "event ids deduped"

# ------------------------------------------- 3. catch up to HEAD's schema
step "3. Schema catch-up (the frozen 2026-08 baseline — still has schedulePackage)"
# Reads a CHECKED-IN snapshot, not `git show HEAD:prisma/schema.prisma`.
# HEAD works only while this branch is unmerged: the moment it lands, HEAD stops
# having SCHEDULED_TIME and this step aborts. The snapshot makes the rehearsal
# reproducible from any checkout. Same file migrate.sh uses.
BASELINE="prisma/sql/baseline-2026-08.prisma"
[[ -f "$BASELINE" ]] || { red "ABORT: missing $BASELINE"; exit 1; }
cp "$BASELINE" "$TMPDIR_REL/pre.prisma"
grep -q 'enum SCHEDULED_TIME' "$TMPDIR_REL/pre.prisma" \
  || { red "ABORT: the baseline has no SCHEDULED_TIME; it is not a valid 'before' state."; exit 1; }
docker exec --user node -w /workspace/minar-cruise \
  -e DATABASE_URL="$URL" -e DIRECT_URL="$URL" "$DEVC" \
  npx prisma migrate diff --from-url "$URL" \
    --to-schema-datamodel "$TMPDIR_REL/pre.prisma" --script > "$TMPDIR_REL/catchup.sql"
# The catch-up legitimately drops columns this branch superseded (e.g.
# Amenities.description, replaced by the AmenityItem table). What it must NEVER
# drop is a column a later backfill still has to read — that is trap #2 in the
# header. Guard narrowly on those, and merely report the rest.
if grep -iE 'DROP (COLUMN|TABLE)' "$TMPDIR_REL/catchup.sql" \
   | grep -iE 'schedulePackage|fromTime|toTime|"Schedule"|"Booking"' ; then
  red "ABORT: catch-up would drop a column a backfill still needs."
  exit 1
fi
if grep -qiE 'DROP (COLUMN|TABLE)' "$TMPDIR_REL/catchup.sql"; then
  echo "  (benign drops, superseded by this branch:)"
  grep -iE 'DROP (COLUMN|TABLE)' "$TMPDIR_REL/catchup.sql" | sed 's/^/    /'
fi
psqlf < "$TMPDIR_REL/catchup.sql" >/dev/null
grn "caught up ($(wc -l < "$TMPDIR_REL/catchup.sql" | tr -d ' ') statements applied)"
# BookingConfig is a singleton the app upserts; 001_expand ALTERs it, and the
# seat rule reads maxBoatSeat from it.
psqlc "INSERT INTO \"BookingConfig\" (id) VALUES ('singleton') ON CONFLICT DO NOTHING;" >/dev/null

# --------------------------------------------- 4. 2026-08-decouple-slots
step "4. 2026-08-decouple-slots"
psqlf < "$HERE/000_audit.sql" > "$TMPDIR_REL/audit.txt" || true
grn "audit written to $TMPDIR_REL/audit.txt"
psqlf < "$HERE/001_expand.sql"                  >/dev/null; grn "001 expand"
psqlf < "$HERE/002_resolve_known_overlaps.sql"  >/dev/null; grn "002 overlaps resolved"
# 002 is the ONLY step in the whole chain that removes a Booking, and it does so
# as a cascade off two schedules it deletes by name. Snapshot here so step 5 can
# separate "002 did what it was told" from "something else ate rows".
BK_AFTER_002=$(psqlq 'SELECT count(*) FROM "Booking"')
psqlf < "$HERE/003_backfill_closures.sql"       > "$TMPDIR_REL/closures.txt"; grn "003 closures backfilled"
psqlf < "$HERE/004_backfill_booking_status.sql" > "$TMPDIR_REL/status.txt";   grn "004 booking status"
psqlf < "$HERE/005_verify.sql"                  > "$TMPDIR_REL/verify.txt";   grn "005 verified"
psqlf < "$HERE/006_contract.sql"                > "$TMPDIR_REL/contract.txt"; grn "006 CONTRACTED"

# ------------------------------------------------------- 5. assertions
step "5. Assertions"
fail=0
assert() { # name expected actual
  if [[ "$2" == "$3" ]]; then grn "  ok   $1 = $3";
  else red "  FAIL $1: expected $2, got $3"; fail=1; fi
}
# ## Why most of these are derived and four are not
#
# Every count here used to be a literal calibrated to backup/2026-08-16_02-19-27.
# That is the worst kind of maintenance trap: a newer dump makes ALL of them
# wrong simultaneously, so the rehearsal fails on arithmetic and says nothing
# about whether the migration is correct — and the cheapest way out is to paste
# in the new numbers, which quietly re-calibrates the test to whatever the code
# just did. Anything the chain *promises* is now measured on the
# restored-but-unmigrated copy in step 1 and compared against itself.
#
# Four numbers stay literal — "bookings cascaded by 002", "admin holds",
# "confirmed" and "closures" — because they are OUTCOMES of a decision or a
# classifier, not invariants: nothing in the pre-migration database predicts
# them. Each is labelled with the dump it was measured against and the date, and
# each has a DERIVED assertion standing next to it that does not move. If you
# point this at a new dump, expect exactly those four to move, re-measure them
# and update the date. If anything else moves, that is a finding.

# --- preserved-by-construction ------------------------------------ derived
# Nothing in the chain inserts or deletes a User.
assert "users preserved"      "$USR_PRE" "$(psqlq 'SELECT count(*) FROM "User"')"

# Bookings are NOT simply preserved, and pretending otherwise hid the reason:
# 002_resolve_known_overlaps.sql deletes the two 2026-05-03 17:30 schedules by
# name, and "Booking"."scheduleId" is ON DELETE CASCADE, so their bookings go
# with them. That is a recorded owner decision, not drift.
#
# So make the two claims separately:
#   1. nothing AFTER 002 loses a booking — the real invariant, fully derived;
#   2. 002 removed exactly the audited number. Literal, but double-guarded: 002
#      itself RAISEs unless those schedules still hold 4 bookings/150 seats and
#      7/26, so a dump where this changed aborts the chain long before step 5.
#   measured: backup/2026-08-30_13-57-02/db.sql, 2026-09-23 — 1932 -> 1921
assert "bookings cascaded by 002"        11 "$((BK_PRE - BK_AFTER_002))"
assert "bookings preserved after 002" "$BK_AFTER_002" "$(psqlq 'SELECT count(*) FROM "Booking"')"

assert "orphan bookings"              0 "$(psqlq 'SELECT count(*) FROM "Booking" b LEFT JOIN "Schedule" s ON s.id=b."scheduleId" WHERE s.id IS NULL')"
assert "bookings without status"      0 "$(psqlq 'SELECT count(*) FROM "Booking" WHERE status IS NULL')"

# --- booking status ------------------------------------- outcome + partition
# CONFIRMED vs ADMIN_HOLD is a CLASSIFIER result: 004_backfill_booking_status.sql
# weighs Payments and Events evidence per booking. It cannot be derived from the
# pre-migration copy, which has no status column at all to read. So the split
# stays literal — but the PARTITION does not: every booking must land in exactly
# one of the two, and that is checkable against the live total. If the classifier
# changes, the two literals move and the partition assertion does not, which is
# precisely the split you want.
#   measured: backup/2026-08-30_13-57-02/db.sql, 2026-09-23
assert "admin holds"                141 "$(psqlq $'SELECT count(*) FROM "Booking" WHERE status=\'ADMIN_HOLD\'')"
assert "confirmed"                 1780 "$(psqlq $'SELECT count(*) FROM "Booking" WHERE status=\'CONFIRMED\'')"
assert "statuses partition bookings" "$(psqlq 'SELECT count(*) FROM "Booking"')" \
  "$(psqlq $'SELECT count(*) FROM "Booking" WHERE status IN (\'CONFIRMED\',\'ADMIN_HOLD\')')"

# --- closures ------------------------------------------- outcome + invariant
# 003_backfill_closures.sql is range algebra: union the closed windows per day,
# subtract the windows live sailings already occupy, emit the remainder. The row
# count that falls out is not predictable from a count of BLOCKED rows — 231 rows
# became 126 here, 229 became 125 on the previous dump — so it stays literal.
#   measured: backup/2026-08-30_13-57-02/db.sql, 2026-09-23 — 231 -> 126
#
# The two things that ARE promised get derived assertions beside it: closures
# only ever shrink, and they never appear on a day that was not already shut.
CLOSURES=$(psqlq $'SELECT count(*) FROM "Schedule" WHERE "scheduleStatus"=\'BLOCKED\'')
assert "closures"                   126 "$CLOSURES"
if [[ "$CLOSURES" -le "$BLOCKED_PRE" ]]; then
  grn "  ok   closures only shrank ($BLOCKED_PRE -> $CLOSURES)"
else
  red "  FAIL closures GREW: $BLOCKED_PRE -> $CLOSURES"; fail=1
fi
assert "closure days all previously shut" 0 \
  "$(psqlq "SELECT count(*) FROM (SELECT DISTINCT day::text AS d FROM \"Schedule\" WHERE \"scheduleStatus\"='BLOCKED') q WHERE q.d <> ALL (string_to_array('$BLOCKED_DAYS_PRE', ','))")"

assert "rows missing instants"        0 "$(psqlq 'SELECT count(*) FROM "Schedule" WHERE "startsAt" IS NULL OR "endsAt" IS NULL')"
assert "day<>startsAt"                0 "$(psqlq $'SELECT count(*) FROM "Schedule" WHERE ("startsAt" AT TIME ZONE \'Asia/Kolkata\')::date <> day')"
assert "closures with a package"      0 "$(psqlq $'SELECT count(*) FROM "Schedule" WHERE "scheduleStatus"=\'BLOCKED\' AND "packageId" IS NOT NULL')"
assert "overlapping pairs (ALL dates)" 0 "$(psqlq $'SELECT count(*) FROM "Schedule" a JOIN "Schedule" b ON a.id<b.id AND tstzrange(a."startsAt",a."endsAt",\'[)\') && tstzrange(b."startsAt",b."endsAt",\'[)\')')"
assert "SCHEDULED_TIME dropped"       0 "$(psqlq "SELECT count(*) FROM pg_type WHERE typname='SCHEDULED_TIME'")"
assert "schedulePackage dropped"      0 "$(psqlq "SELECT count(*) FROM information_schema.columns WHERE table_name='Schedule' AND column_name='schedulePackage'")"
assert "exclude constraint present"   1 "$(psqlq "SELECT count(*) FROM pg_constraint WHERE conrelid='\"Schedule\"'::regclass AND conname='Schedule_no_overlapping_sailings'")"
assert "btree_gist NOT installed"     0 "$(psqlq "SELECT count(*) FROM pg_extension WHERE extname='btree_gist'")"

# The point of the whole migration: a second same-package departure now stores.
step "6. Proving the feature — two departures, one package, one day"
psqlc "INSERT INTO \"Schedule\" (id,day,\"startsAt\",\"endsAt\",\"packageId\",\"scheduleStatus\",\"isTimeOverridden\",\"createdAt\",\"updatedAt\")
 SELECT 'rehearse-early', DATE '2027-03-01',
        TIMESTAMPTZ '2027-03-01 15:30:00+05:30', TIMESTAMPTZ '2027-03-01 16:30:00+05:30',
        id,'AVAILABLE',true,now(),now() FROM \"Package\" WHERE slug IS NOT NULL LIMIT 1;" >/dev/null
psqlc "INSERT INTO \"Schedule\" (id,day,\"startsAt\",\"endsAt\",\"packageId\",\"scheduleStatus\",\"isTimeOverridden\",\"createdAt\",\"updatedAt\")
 SELECT 'rehearse-late', DATE '2027-03-01',
        TIMESTAMPTZ '2027-03-01 17:30:00+05:30', TIMESTAMPTZ '2027-03-01 18:30:00+05:30',
        id,'AVAILABLE',true,now(),now() FROM \"Package\" WHERE slug IS NOT NULL LIMIT 1;" >/dev/null
assert "two departures, same package, same day" 2 \
  "$(psqlq "SELECT count(*) FROM \"Schedule\" WHERE day=DATE '2027-03-01'")"

# ...and an overlapping third is still refused.
if psqlc "INSERT INTO \"Schedule\" (id,day,\"startsAt\",\"endsAt\",\"packageId\",\"scheduleStatus\",\"isTimeOverridden\",\"createdAt\",\"updatedAt\")
 SELECT 'rehearse-clash', DATE '2027-03-01',
        TIMESTAMPTZ '2027-03-01 16:00:00+05:30', TIMESTAMPTZ '2027-03-01 17:00:00+05:30',
        id,'AVAILABLE',true,now(),now() FROM \"Package\" WHERE slug IS NOT NULL LIMIT 1;" >/dev/null 2>&1; then
  red "  FAIL overlapping departure was ACCEPTED"; fail=1
else
  grn "  ok   overlapping departure rejected (23P01)"
fi

# ...and a closure blocks a sailing inside it.
psqlc "INSERT INTO \"Schedule\" (id,day,\"startsAt\",\"endsAt\",\"packageId\",\"scheduleStatus\",\"isTimeOverridden\",\"createdAt\",\"updatedAt\")
 VALUES ('rehearse-closure', DATE '2027-03-02',
        TIMESTAMPTZ '2027-03-02 00:00:00+05:30', TIMESTAMPTZ '2027-03-03 00:00:00+05:30',
        NULL,'BLOCKED',false,now(),now());" >/dev/null
if psqlc "INSERT INTO \"Schedule\" (id,day,\"startsAt\",\"endsAt\",\"packageId\",\"scheduleStatus\",\"isTimeOverridden\",\"createdAt\",\"updatedAt\")
 SELECT 'rehearse-in-closure', DATE '2027-03-02',
        TIMESTAMPTZ '2027-03-02 10:00:00+05:30', TIMESTAMPTZ '2027-03-02 12:00:00+05:30',
        id,'AVAILABLE',true,now(),now() FROM \"Package\" WHERE slug IS NOT NULL LIMIT 1;" >/dev/null 2>&1; then
  red "  FAIL sailing inside a whole-day closure was ACCEPTED"; fail=1
else
  grn "  ok   whole-day closure rejects a sailing inside it"
fi

# ...and so does a HISTORICAL pair. This is what distinguishes the global
# constraint from the grandfathered one it replaced: 2019 sits far below the old
# 2026-06-01 cutoff, so under the previous predicate BOTH of these inserts
# succeeded. If this proof starts passing trivially, the exemption is back.
psqlc "INSERT INTO \"Schedule\" (id,day,\"startsAt\",\"endsAt\",\"packageId\",\"scheduleStatus\",\"isTimeOverridden\",\"createdAt\",\"updatedAt\")
 SELECT 'rehearse-historic', DATE '2019-01-05',
        TIMESTAMPTZ '2019-01-05 10:00:00+05:30', TIMESTAMPTZ '2019-01-05 12:00:00+05:30',
        id,'AVAILABLE',true,now(),now() FROM \"Package\" WHERE slug IS NOT NULL LIMIT 1;" >/dev/null
if psqlc "INSERT INTO \"Schedule\" (id,day,\"startsAt\",\"endsAt\",\"packageId\",\"scheduleStatus\",\"isTimeOverridden\",\"createdAt\",\"updatedAt\")
 SELECT 'rehearse-historic-clash', DATE '2019-01-05',
        TIMESTAMPTZ '2019-01-05 11:00:00+05:30', TIMESTAMPTZ '2019-01-05 13:00:00+05:30',
        id,'AVAILABLE',true,now(),now() FROM \"Package\" WHERE slug IS NOT NULL LIMIT 1;" >/dev/null 2>&1; then
  red "  FAIL historical overlap was ACCEPTED — the constraint is not global"; fail=1
else
  grn "  ok   historical overlap rejected (no grandfather cutoff)"
fi

step "Result"
if [[ $fail -eq 0 ]]; then
  grn "ALL ASSERTIONS PASSED — $DB now holds contracted production data."
  echo "Reports kept in $TMPDIR_REL/ : audit.txt closures.txt status.txt verify.txt contract.txt catchup.sql"
else
  red "SOME ASSERTIONS FAILED (see above)."; exit 1
fi
