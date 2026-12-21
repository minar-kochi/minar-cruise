#!/usr/bin/env bash
#
# migrate.sh — bring ANY minar-cruise database up to the current schema.prisma,
# from whatever state it is in, in one command.
#
#   bash prisma/sql/migrate.sh "postgres://user:pw@host:5432/dbname"
#   bash prisma/sql/migrate.sh                # falls back to $DATABASE_URL
#   bash prisma/sql/migrate.sh --plan "$URL"  # print what WOULD run, touch nothing
#
# Idempotent. Re-running is a no-op: every step is recorded in a `minar.migration`
# ledger with the sha256 of the file that produced it, so a second deploy applies
# nothing and a THIRD one after someone edits an applied file says so loudly
# rather than silently diverging.
#
#
# ## What it does
#
# Detects which of four states the target is in and runs only what is missing:
#
#   EMPTY        no tables            -> push the current schema, add the
#                                       constraints db push cannot express, seed
#   LEGACY       has Schedule.fromTime -> the full chain below
#   POST_TZ      has schedulePackage   -> the 2026-08-decouple-slots half
#   CONTRACTED   neither               -> later additive steps, then verify
#
# The full chain, in the only order that works:
#
#    1 2026-08-tz/000_preflight.sql            read-only gates
#    2 2026-08-tz/001_expand.sql               additive
#    3 backfill-schedule-instants.ts           strings -> instants
#    4 2026-08-tz/002_resolve_known_typos.sql  hand-decided string fixes
#    5 backfill-schedule-instants.ts AGAIN     <- carries step 4 into the instants
#    6 2026-08-tz/002_verify.sql               gate
#    7 2026-08-tz/003_timestamptz.sql          type change
#    8 2026-08-tz/004_contract.sql             IRREVERSIBLE (drops fromTime/toTime)
#    9 2026-08-events-unique/001_dedupe.sql    so the UNIQUE index can build
#   10 catch-up to baseline-2026-08.prisma     <- NOT to schema.prisma. See below.
#   11 2026-08-decouple-slots/000_audit.sql    report
#   12 2026-08-decouple-slots/001_expand.sql   additive
#   13 2026-08-decouple-slots/002_resolve_known_overlaps.sql
#   14 2026-08-decouple-slots/003_backfill_closures.sql
#   15 2026-08-decouple-slots/004_backfill_booking_status.sql
#   16 2026-08-decouple-slots/005_verify.sql + scalar gates
#   17 pg_dump                                 <- refuses to continue if it fails
#   18 2026-08-decouple-slots/006_contract.sql IRREVERSIBLE
#   19 2026-09-event-packages/000_private_packages_enquiry_only.sql
#      (only when isBookableOnline arrived during this run)
#      2026-09-event-packages/001_only_scheduled_sailings.sql  additive
#      2026-09-event-packages/002_home_page_toggles.sql        additive + backfill
#      2026-09-event-packages/003_drop_package_type.sql        drops what 002 read
#      (BEFORE step 20, which would drop packageType first; also runs alone
#      on a CONTRACTED database)
#      2026-10-checkout-leads/001_lead_fields.sql             additive
#      2026-10-checkout-leads/002_call_back.sql               additive
#      2026-10-checkout-leads/003_call_list.sql               additive
#      (also runs alone on a CONTRACTED database)
#   20 catch-up to schema.prisma               picks up 2026-08-events-unique
#   21 seed the BookingConfig singleton
#   22 drift check                             must print nothing
#
# Steps 5 and 10 are the two that are easy to leave out and impossible to notice:
#
#   - WITHOUT 5, step 4 corrects `fromTime` STRINGS that step 3 has already read,
#     and step 7 then drops the strings — freezing the uncorrected instants. That
#     is how a 960-minute phantom sailing survived every invariant check on
#     cmggbnj850069o90kqaibjw7y until an overlap constraint finally tripped over
#     it. The backfill is idempotent, so the second pass is free.
#
#   - WITHOUT 10 (or if it targeted schema.prisma instead), `schedulePackage` is
#     dropped before step 14 can read it, and every BLOCKED slot marker silently
#     becomes an un-migratable row. baseline-2026-08.prisma exists precisely so
#     this shape is reproducible from any checkout — see its header.
#
#
# ## Requirements
#
#   psql              and either pg_dump on PATH, or MINAR_PG_CONTAINER set
#   node / npx        or MINAR_NODE_CONTAINER set
#
# On the workspace Mac neither exists on the host on purpose, so run it as:
#
#   MINAR_PG_CONTAINER=minar-postgres MINAR_NODE_CONTAINER=minar-dev \
#     bash prisma/sql/migrate.sh "postgres://myuser:mypassword@localhost:5432/myapp"
#
# On a server that has both, pass nothing and it uses them directly.
set -euo pipefail

# --------------------------------------------------------------- arguments
PLAN_ONLY=0
URL=""
for arg in "$@"; do
  case "$arg" in
    --plan|--dry-run) PLAN_ONLY=1 ;;
    -h|--help) sed -n '2,70p' "$0"; exit 0 ;;
    *) URL="$arg" ;;
  esac
done
URL="${URL:-${DATABASE_URL:-}}"

cd "$(dirname "$0")/../.."                    # -> minar-cruise/
SQLDIR="prisma/sql"
TZDIR="$SQLDIR/2026-08-tz"
DSDIR="$SQLDIR/2026-08-decouple-slots"
EPDIR="$SQLDIR/2026-09-event-packages"
CLDIR="$SQLDIR/2026-10-checkout-leads"
EVDIR="$SQLDIR/2026-08-events-unique"
BASELINE="$SQLDIR/baseline-2026-08.prisma"

red()  { printf '\033[31m%s\033[0m\n' "$*"; }
grn()  { printf '\033[32m%s\033[0m\n' "$*"; }
ylw()  { printf '\033[33m%s\033[0m\n' "$*"; }
step() { printf '\n\033[1;36m===== %s =====\033[0m\n' "$*"; }
die()  { red "ABORT: $*"; exit 1; }

[[ -n "$URL" ]] || die "no database url. Pass one, or set DATABASE_URL."
[[ -f "$BASELINE" ]] || die "missing $BASELINE — the migration is not reproducible without it."

# Parse the target db name out of the URL, for display and for the backfill's
# own --expect-db guard. Strip any ?query first so `?pgbouncer=true` is not
# mistaken for part of the name.
DBNAME="${URL##*/}"; DBNAME="${DBNAME%%\?*}"
HOSTPART="${URL#*@}"; HOSTPART="${HOSTPART%%/*}"
[[ -n "$DBNAME" ]] || die "could not read a database name out of the url."

# Refuse the connection pooler outright. DDL, advisory locks and the FOR UPDATE
# work below all need one real session; pgbouncer in transaction mode does not
# give you one, and the failures it produces are intermittent and confusing
# rather than loud. DATABASE_URL_POOLED is for the app, never for this.
case "$URL" in
  *pgbouncer=true*|*:6432/*|*:6428/*)
    die "that is the pooled connection. Migrations need the DIRECT url (port 5432), not pgbouncer." ;;
esac

# psql speaks libpq, which rejects Prisma-only query parameters outright
# ("invalid URI query parameter"). Strip them for psql/pg_dump; Prisma still
# gets the original $URL, which is the one it knows how to read.
PSQL_URL="$URL"
if [[ "$PSQL_URL" == *"?"* ]]; then
  _base="${PSQL_URL%%\?*}"; _qs="${PSQL_URL#*\?}"; _keep=""
  _IFS_OLD="$IFS"; IFS='&'
  for _kv in $_qs; do
    case "$_kv" in
      schema=*|pgbouncer=*|connection_limit=*|pool_timeout=*|connect_timeout=*) ;;
      "") ;;
      *) _keep="${_keep:+$_keep&}$_kv" ;;
    esac
  done
  IFS="$_IFS_OLD"
  PSQL_URL="$_base${_keep:+?$_keep}"
fi

# ------------------------------------------------------------- runners
# psql and node run either natively or inside a container, so one script serves
# both the workspace Mac (no node on the host, on purpose) and a real server.
PG_CONTAINER="${MINAR_PG_CONTAINER:-}"
NODE_CONTAINER="${MINAR_NODE_CONTAINER:-}"

if [[ -n "$PG_CONTAINER" ]]; then
  docker ps --format '{{.Names}}' | grep -qx "$PG_CONTAINER" \
    || die "container '$PG_CONTAINER' is not running."
  psql_()    { docker exec -i  "$PG_CONTAINER" psql "$PSQL_URL" "$@"; }
  pgdump_()  { docker exec -i  "$PG_CONTAINER" pg_dump "$PSQL_URL" "$@"; }
else
  command -v psql    >/dev/null || die "psql not found. Install it, or set MINAR_PG_CONTAINER."
  psql_()    { psql "$PSQL_URL" "$@"; }
  pgdump_()  { pg_dump "$PSQL_URL" "$@"; }
fi

if [[ -n "$NODE_CONTAINER" ]]; then
  docker ps --format '{{.Names}}' | grep -qx "$NODE_CONTAINER" \
    || die "container '$NODE_CONTAINER' is not running."
  # DATABASE_URL and DIRECT_URL are both set: schema.prisma declares
  # `directUrl = env("DIRECT_URL")` and the Prisma CLI hard-errors without it.
  node_() { docker exec --user node -w /workspace/minar-cruise \
              -e DATABASE_URL="$URL" -e DIRECT_URL="$URL" "$NODE_CONTAINER" "$@"; }
else
  command -v npx >/dev/null || die "npx not found. Install node, or set MINAR_NODE_CONTAINER."
  node_() { DATABASE_URL="$URL" DIRECT_URL="$URL" "$@"; }
fi

# psql helpers. -X ignores ~/.psqlrc; ON_ERROR_STOP turns a mid-file failure into
# a non-zero exit instead of a partially applied file.
q()    { psql_ -X -tAc "$1"; }
runc() { psql_ -X -v ON_ERROR_STOP=1 -c "$1" >/dev/null; }
runf() { psql_ -X -v ON_ERROR_STOP=1 -f - < "$1"; }

# ---------------------------------------------------------------- safety
# The Prisma CLI loads .env and BEATS an inline DATABASE_URL, so `prisma db push`
# aimed elsewhere has been observed running against the dev database instead.
# Ask the server what it actually connected to before writing anything.
ACTUAL="$(q 'SELECT current_database()')" || die "cannot connect to $HOSTPART/$DBNAME"
[[ "$ACTUAL" == "$DBNAME" ]] \
  || die "connected to '$ACTUAL' but the url names '$DBNAME'. Refusing to guess."

step "Target"
echo "  host      $HOSTPART"
echo "  database  $ACTUAL"
echo "  mode      $([[ $PLAN_ONLY -eq 1 ]] && echo 'PLAN ONLY (nothing will be written)' || echo 'APPLY')"

# ---------------------------------------------------------------- ledger
# The ledger lives in its OWN schema, not in public.
#
# It was in `public._minar_migration` for exactly one test run, which is how
# long it took to discover that `prisma db push` and `prisma migrate diff` both
# reconcile the whole public schema against schema.prisma — and a table Prisma
# does not know about is a table Prisma drops. The ledger recording the
# migration was being deleted BY the migration, so the next run would have
# re-applied every step against an already-migrated database.
#
# Prisma manages only the default schema unless `multiSchema` is enabled, so
# anything in `minar` is invisible to it.
LEDGER='minar.migration'
ensure_ledger() {
  [[ $PLAN_ONLY -eq 1 ]] && return 0
  runc "CREATE SCHEMA IF NOT EXISTS minar;
        CREATE TABLE IF NOT EXISTS $LEDGER (
          name       text PRIMARY KEY,
          checksum   text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now(),
          note       text
        );"
}
ensure_ledger

sha() { # sha256sum on Linux, shasum on macOS — neither is present on both.
  if [[ ! -f "$1" ]]; then echo "-"; return 0; fi
  if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -c1-16
  else shasum -a 256 "$1" | cut -c1-16; fi
}

# Plan mode records what it *would* do in a delimited string rather than an
# associative array: macOS ships bash 3.2, which has none.
_PLANNED=" "

is_applied() {
  if [[ $PLAN_ONLY -eq 1 ]]; then
    case "$_PLANNED" in *" $1 "*) return 0 ;; *) return 1 ;; esac
  fi
  [[ "$(q "SELECT count(*) FROM $LEDGER WHERE name = '$1'")" == "1" ]]
}

record() { # name checksum [note]
  [[ $PLAN_ONLY -eq 1 ]] && { _PLANNED="$_PLANNED$1 "; return 0; }
  runc "INSERT INTO $LEDGER (name, checksum, note)
        VALUES ('$1', '$2', $([[ -n "${3:-}" ]] && echo "'$3'" || echo 'NULL'))
        ON CONFLICT (name) DO NOTHING;"
}

# Detects a file edited after it was applied. Not fatal — an edit is often just a
# comment — but it must be said out loud, because the ledger will otherwise keep
# reporting the step as done while the file no longer describes what ran.
checksum_warn() { # name checksum
  [[ $PLAN_ONLY -eq 1 ]] && return 0
  local was; was="$(q "SELECT checksum FROM $LEDGER WHERE name = '$1'")"
  [[ -n "$was" && "$was" != "$2" ]] && \
    ylw "  NOTE  $1 has changed since it was applied ($was -> $2). The database still holds the OLD result."
  return 0
}

# Apply one .sql file, once.
sqlstep() { # name file
  local name="$1" file="$2" ck; ck="$(sha "$file")"
  [[ -f "$file" ]] || die "missing migration file: $file"
  if is_applied "$name"; then checksum_warn "$name" "$ck"; grn "  skip  $name (already applied)"; return 0; fi
  if [[ $PLAN_ONLY -eq 1 ]]; then ylw "  WOULD RUN  $name  ($file)"; record "$name" "$ck"; return 0; fi
  echo "  ---- $name"
  runf "$file"
  record "$name" "$ck"
  grn "  ok    $name"
}

# Read-only reports: always run, never recorded.
report() { # label file
  [[ $PLAN_ONLY -eq 1 ]] && { ylw "  WOULD REPORT  $1"; return 0; }
  echo "  ---- $1"
  runf "$2" || true
}

# Numeric invariant gate. This is deliberately NOT a parse of 005_verify.sql's
# rendered tables — that output is for humans and its shape is not a contract.
gate() { # label expected query
  [[ $PLAN_ONLY -eq 1 ]] && { ylw "  WOULD GATE  $1 == $2"; return 0; }
  local got; got="$(q "$3")"
  if [[ "$got" == "$2" ]]; then grn "  ok    $1 = $got"; else
    red "  FAIL  $1: expected $2, got $got"; GATE_FAIL=1; fi
}
GATE_FAIL=0

# Bring the database to the shape a given .prisma file describes.
#
# `migrate diff --from-url` rather than `db push`: db push reads .env and beats
# an inline DATABASE_URL, so it cannot be reliably aimed at another database.
# --from-url is explicit and cannot be redirected.
catchup() { # name schemafile guard_regex_or_empty [plan_expected_regex]
  local name="$1" schema="$2" guard="${3:-}" plan_ok="${4:-}" ck; ck="$(sha "$schema")"
  if is_applied "$name"; then checksum_warn "$name" "$ck"; grn "  skip  $name (already applied)"; return 0; fi
  local out=".migrate-tmp/$name.sql"
  mkdir -p .migrate-tmp
  node_ npx prisma migrate diff --from-url "$URL" --to-schema-datamodel "$schema" --script > "$out"
  if [[ -n "$guard" ]]; then
    # A catch-up that drops a column a LATER backfill still has to read is the
    # single most destructive thing this script could do, and it would look like
    # a clean run. Refuse rather than warn.
    local hits; hits="$(grep -iE 'DROP (COLUMN|TABLE)' "$out" | grep -iE "$guard" || true)"
    if [[ -n "$hits" ]]; then
      # PLAN MODE CAVEAT. `migrate diff --from-url` reads the database AS IT IS,
      # and a plan run has applied nothing — so against a LEGACY database the
      # diff still sees the columns that 004_contract.sql drops at step 8, and
      # naturally proposes dropping them here. That is an artefact of the dry
      # run, not a hazard, and treating it as fatal made `--plan` impossible to
      # complete against exactly the state it is most needed for.
      #
      # $4 names the columns an EARLIER step of this same run would already have
      # dropped. Anything outside that set is still fatal in either mode --
      # notably schedulePackage, which 003_backfill_closures.sql reads AFTER this
      # step and which nothing before it drops.
      if [[ $PLAN_ONLY -eq 1 && -n "$plan_ok" ]]; then
        local unexpected; unexpected="$(printf '%s\n' "$hits" | grep -ivE "$plan_ok" || true)"
        if [[ -n "$unexpected" ]]; then
          printf '%s\n' "$unexpected"
          die "$name would drop a column a later step still needs (matched /$guard/). See $out."
        fi
        ylw "  note  $name would drop $(printf '%s' "$hits" | tr -d '\n' | sed 's/  */ /g')"
        ylw "        expected in PLAN mode: an earlier step (2026-08-tz/004_contract.sql)"
        ylw "        drops these, and a plan run performs nothing. Not a hazard."
      else
        printf '%s\n' "$hits"
        die "$name would drop a column a later step still needs (matched /$guard/). See $out."
      fi
    fi
  fi
  local n; n="$(grep -cE '^[^-]' "$out" || true)"
  if [[ $PLAN_ONLY -eq 1 ]]; then ylw "  WOULD RUN  $name  ($n statements)"; record "$name" "$ck"; return 0; fi
  if [[ "$n" -eq 0 ]]; then grn "  ok    $name (already in shape, 0 statements)";
  else echo "  ---- $name ($n statements)"; runf "$out"; grn "  ok    $name"; fi
  ensure_ledger   # a catch-up is a public/ reconcile too
  record "$name" "$ck"
}

backfill() { # name
  local name="$1"
  if is_applied "$name"; then grn "  skip  $name (already applied)"; return 0; fi
  if [[ $PLAN_ONLY -eq 1 ]]; then ylw "  WOULD RUN  $name (backfill-schedule-instants.ts)"; record "$name" "-"; return 0; fi
  echo "  ---- $name"
  node_ npx tsx prisma/scripts/backfill-schedule-instants.ts --apply --expect-db="$DBNAME" 2>&1 | tail -6
  record "$name" "-"
  grn "  ok    $name"
}

# The 2026-09 steps. Called from two places: straight after the 2026-08 contract
# on a database walking the full chain, and on its own for a CONTRACTED one.
# In the full chain they MUST precede catchup-current, because 003 drops
# packageType and 002's backfill reads it first — a catch-up to the current
# schema.prisma would drop it before 002 ever ran. The ledger makes the second
# call a no-op.
event_package_steps() {
  step "2026-09-event-packages"
  # 000 only where isBookableOnline arrived during THIS run — see its header.
  if [[ $HAD_BOOKABLE_ONLINE -eq 0 ]]; then
    sqlstep ep-000 "$EPDIR/000_private_packages_enquiry_only.sql"
  elif ! is_applied ep-000; then
    record ep-000 "-" 'not applicable: isBookableOnline predates this run'
    grn "  skip  ep-000 (isBookableOnline already existed; admin values kept)"
  fi
  sqlstep ep-001 "$EPDIR/001_only_scheduled_sailings.sql"
  sqlstep ep-002 "$EPDIR/002_home_page_toggles.sql"
  sqlstep ep-003 "$EPDIR/003_drop_package_type.sql"
}

# The 2026-10 steps: additive only, so unlike the 2026-09 ones they do not care
# whether they run before or after catchup-current. Called from the same two
# places for the same reason; the ledger makes the second call a no-op.
checkout_lead_steps() {
  step "2026-10-checkout-leads"
  sqlstep cl-001 "$CLDIR/001_lead_fields.sql"
  sqlstep cl-002 "$CLDIR/002_call_back.sql"
  sqlstep cl-003 "$CLDIR/003_call_list.sql"
}

# ---------------------------------------------------------------- state
has_table()  { [[ "$(q "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='$1'")" != "0" ]]; }
has_column() { [[ "$(q "SELECT count(*) FROM information_schema.columns WHERE table_name='$1' AND column_name='$2'")" != "0" ]]; }

# Read BEFORE anything runs: whether every package's isBookableOnline was chosen
# by someone, or is about to arrive as a blanket default. See ep-000.
HAD_BOOKABLE_ONLINE=0
has_table "Package" && has_column "Package" "isBookableOnline" && HAD_BOOKABLE_ONLINE=1

if   ! has_table "Schedule";                     then STATE=EMPTY
elif   has_column "Schedule" "fromTime";         then STATE=LEGACY
elif   has_column "Schedule" "schedulePackage";  then STATE=POST_TZ
else                                                  STATE=CONTRACTED
fi

step "Detected state: $STATE"
case "$STATE" in
  EMPTY)      echo "  No Schedule table. Treating this as a new database." ;;
  LEGACY)     echo "  Schedule.fromTime present — pre-2026-08-tz. The full chain will run." ;;
  POST_TZ)    echo "  Instants present, schedulePackage still present — the decouple-slots half will run." ;;
  CONTRACTED) echo "  Already contracted. Later additive steps only, then verify." ;;
esac

# =====================================================================
# EMPTY — a new database. None of the historical chain applies to it, and
# running 001_expand against a modern schema would fail. Push the current shape,
# add what db push cannot express, and record the chain as satisfied so a later
# run does not try to walk it.
# =====================================================================
if [[ "$STATE" == "EMPTY" ]]; then
  step "New database — pushing the current schema"
  if [[ $PLAN_ONLY -eq 1 ]]; then
    ylw "  WOULD RUN  prisma db push, then 006_contract.sql constraints, then seed"
  else
    node_ npx prisma db push --skip-generate --accept-data-loss
    ensure_ledger   # db push reconciles public/; re-assert ours survived
    grn "  schema pushed"
    # `db push` creates none of the CHECK or EXCLUDE constraints — they live in
    # SQL because Prisma cannot express them. Without this a fresh environment
    # silently runs with weaker guarantees than production.
    runf "$TZDIR/004_contract.sql" >/dev/null
    runf "$DSDIR/006_contract.sql" >/dev/null
    grn "  constraints applied"
    runc "INSERT INTO \"BookingConfig\" (id) VALUES ('singleton') ON CONFLICT DO NOTHING;"
    grn "  BookingConfig singleton seeded"
    for n in tz-000 tz-001 tz-backfill-1 tz-002-typos tz-backfill-2 tz-003 tz-004 \
             ev-001 catchup-baseline ds-001 ds-002 ds-003 ds-004 ds-006 catchup-current \
             ep-000 ep-001 ep-002 ep-003 cl-001 cl-002 cl-003; do
      record "$n" "-" 'not applicable: database created at the current schema'
    done
    grn "  chain recorded as not-applicable for a fresh database"
  fi
fi

# =====================================================================
# LEGACY — the 2026-08-tz chain, on the old shape.
# =====================================================================
if [[ "$STATE" == "LEGACY" ]]; then
  step "2026-08-tz — time strings to UTC instants"
  report "000_preflight (read-only gates)" "$TZDIR/000_preflight.sql"
  sqlstep tz-001        "$TZDIR/001_expand.sql"
  backfill tz-backfill-1
  sqlstep tz-002-typos  "$TZDIR/002_resolve_known_typos.sql"

  # THE SECOND PASS IS NOT OPTIONAL — see the header. It is what carries the
  # typo correction into startsAt/endsAt before 003 drops the strings it came
  # from. Cheap: the backfill is idempotent.
  backfill tz-backfill-2

  step "2026-08-tz — gates before the irreversible step"
  gate "rows still needing time review" 0 \
    'SELECT count(*) FROM "Schedule" WHERE "needsTimeReview" = true'
  gate "bookable rows with no departure" 0 \
    $'SELECT count(*) FROM "Schedule" WHERE "scheduleStatus" <> \'BLOCKED\' AND ("startsAt" IS NULL OR "endsAt" IS NULL)'
  gate "backwards sailings" 0 \
    'SELECT count(*) FROM "Schedule" WHERE "endsAt" <= "startsAt"'
  gate "day disagrees with startsAt" 0 \
    $'SELECT count(*) FROM "Schedule" WHERE "startsAt" IS NOT NULL AND ("startsAt" AT TIME ZONE \'Asia/Kolkata\')::date <> day'
  [[ $GATE_FAIL -eq 0 ]] || die "2026-08-tz invariants failed. Nothing irreversible has run. Inspect with $TZDIR/002_verify.sql."

  sqlstep tz-003 "$TZDIR/003_timestamptz.sql"
  sqlstep tz-004 "$TZDIR/004_contract.sql"
  grn "2026-08-tz complete"
fi

# =====================================================================
# 2026-08-decouple-slots. Reached either straight from LEGACY above or by
# starting in POST_TZ.
# =====================================================================
if [[ "$STATE" != "EMPTY" && "$STATE" != "CONTRACTED" ]]; then

  step "2026-08-events-unique — dedupe event ids"
  # Must precede the catch-up to the current schema, which builds the UNIQUE
  # index the webhook's idempotency depends on. It cannot build over duplicates.
  sqlstep ev-001 "$EVDIR/001_dedupe_event_ids.sql"

  step "Schema catch-up to the 2026-08 baseline"
  echo "  -> $BASELINE (still has schedulePackage, on purpose)"
  # The guard is the whole point: a catch-up that drops schedulePackage here
  # would leave 003_backfill_closures.sql with nothing to read and every BLOCKED
  # slot marker unconvertible — and it would look like a clean run.
  catchup catchup-baseline "$BASELINE" 'schedulePackage|fromTime|toTime' 'fromTime|toTime'
  runc "INSERT INTO \"BookingConfig\" (id) VALUES ('singleton') ON CONFLICT DO NOTHING;" 2>/dev/null || true

  step "2026-08-decouple-slots"
  report "000_audit (read-only)" "$DSDIR/000_audit.sql"
  sqlstep ds-001 "$DSDIR/001_expand.sql"
  sqlstep ds-002 "$DSDIR/002_resolve_known_overlaps.sql"
  sqlstep ds-003 "$DSDIR/003_backfill_closures.sql"
  sqlstep ds-004 "$DSDIR/004_backfill_booking_status.sql"

  step "Invariants — the gate before the irreversible step"
  report "005_verify (full report)" "$DSDIR/005_verify.sql"

  gate "rows missing instants"        0 'SELECT count(*) FROM "Schedule" WHERE "startsAt" IS NULL OR "endsAt" IS NULL'
  gate "unordered instants"          0 'SELECT count(*) FROM "Schedule" WHERE "endsAt" <= "startsAt"'
  gate "day disagrees with startsAt" 0 $'SELECT count(*) FROM "Schedule" WHERE ("startsAt" AT TIME ZONE \'Asia/Kolkata\')::date <> day'
  gate "closures carrying a package" 0 $'SELECT count(*) FROM "Schedule" WHERE "scheduleStatus"=\'BLOCKED\' AND "packageId" IS NOT NULL'
  gate "sailings with no package"    0 $'SELECT count(*) FROM "Schedule" WHERE "scheduleStatus"<>\'BLOCKED\' AND "packageId" IS NULL'
  gate "sailings over 1440 minutes"  0 $'SELECT count(*) FROM "Schedule" WHERE "endsAt" - "startsAt" > interval \'1440 minutes\''
  gate "bookings without status"     0 'SELECT count(*) FROM "Booking" WHERE status IS NULL'
  gate "RESERVED without expiry"     0 $'SELECT count(*) FROM "Booking" WHERE status=\'RESERVED\' AND "holdExpiresAt" IS NULL'
  gate "orphan bookings"             0 'SELECT count(*) FROM "Booking" b LEFT JOIN "Schedule" s ON s.id=b."scheduleId" WHERE s.id IS NULL'

  # THE one that decides whether 006 can run at all. An exclusion constraint is
  # validated on ADD, so a single surviving pair aborts it — and it aborts AFTER
  # the drops earlier in that file have already committed... which is why it is
  # checked here, before anything irreversible, rather than discovered there.
  gate "overlapping pairs (ALL dates)" 0 \
    $'SELECT count(*) FROM "Schedule" a JOIN "Schedule" b ON a.id<b.id AND tstzrange(a."startsAt",a."endsAt",\'[)\') && tstzrange(b."startsAt",b."endsAt",\'[)\')'

  if [[ $GATE_FAIL -ne 0 ]]; then
    red ""
    red "Invariants failed. NOTHING IRREVERSIBLE HAS RUN — the database is still"
    red "in the expand/backfill state and every step so far is reversible or additive."
    red ""
    red "If 'overlapping pairs' is the failure, list them with:"
    red "  psql \"\$URL\" -f $DSDIR/005_verify.sql"
    red "A pair on 2025-11-13 means the backfill did not re-run after the typo fix."
    exit 1
  fi

  # ------------------------------------------------------------- backup
  # Gate on a restore point, not on a human being awake. 006 drops
  # schedulePackage and the SCHEDULED_TIME type; from there the way back is
  # this file.
  if ! is_applied ds-006; then
    step "Backup before the irreversible step"
    if [[ $PLAN_ONLY -eq 1 ]]; then
      ylw "  WOULD RUN  pg_dump -> backup/<timestamp>/pre-contract.sql"
    else
      TS="$(date +%Y-%m-%d_%H-%M-%S)"
      OUT="backup/$TS"
      mkdir -p "$OUT"
      pgdump_ --no-owner --no-acl > "$OUT/pre-contract.sql" \
        || die "pg_dump failed. Refusing to run an irreversible step with no restore point."
      SZ=$(wc -c < "$OUT/pre-contract.sql" | tr -d ' ')
      # pg_dump writes this trailer last, so its presence is the one cheap proof
      # the dump is complete rather than truncated by a dropped connection.
      grep -q 'PostgreSQL database dump complete' "$OUT/pre-contract.sql" \
        || die "dump has no completion trailer — it is truncated. Refusing to contract."
      [[ "$SZ" -gt 10000 ]] || die "dump is only ${SZ} bytes. Refusing to contract."
      printf 'host=%s\ndb=%s\ntaken=%s\nbefore=2026-08-decouple-slots/006_contract.sql\nbytes=%s\n' \
        "$HOSTPART" "$DBNAME" "$TS" "$SZ" > "$OUT/meta.txt"
      grn "  ok    $OUT/pre-contract.sql ($SZ bytes, trailer present)"
      echo "        restore with: psql \"\$URL\" -f $OUT/pre-contract.sql"
    fi
  fi

  step "2026-08-decouple-slots — contract (IRREVERSIBLE)"
  sqlstep ds-006 "$DSDIR/006_contract.sql"

  event_package_steps
  checkout_lead_steps

  step "Schema catch-up to the current schema.prisma"
  # Safe now: schedulePackage is gone and nothing downstream reads it. This is
  # what applies 2026-08-events-unique's PROCESSING_STATUS/'IGNORED' and the
  # Events.eventId UNIQUE index.
  catchup catchup-current "prisma/schema.prisma" ''
fi

# =====================================================================
# The 2026-09 steps on a CONTRACTED database — the state every environment is
# in once the 2026-08 chain has been walked, so a step gated behind that chain
# would never reach one. A database that walked the chain in this same run
# already took them above, before catchup-current.
# =====================================================================
if [[ "$STATE" == "CONTRACTED" ]]; then
  event_package_steps
  checkout_lead_steps
fi

# =====================================================================
# Always: seed the singletons and prove the result.
# =====================================================================
if [[ $PLAN_ONLY -eq 0 ]]; then
  step "Singletons"
  runc "INSERT INTO \"BookingConfig\" (id) VALUES ('singleton') ON CONFLICT DO NOTHING;"
  grn "  ok    BookingConfig"

  step "Final verification"
  gate "overlapping pairs"           0 $'SELECT count(*) FROM "Schedule" a JOIN "Schedule" b ON a.id<b.id AND tstzrange(a."startsAt",a."endsAt",\'[)\') && tstzrange(b."startsAt",b."endsAt",\'[)\')'
  gate "rows missing instants"       0 'SELECT count(*) FROM "Schedule" WHERE "startsAt" IS NULL OR "endsAt" IS NULL'
  gate "bookings without status"     0 'SELECT count(*) FROM "Booking" WHERE status IS NULL'
  gate "SCHEDULED_TIME type gone"    0 "SELECT count(*) FROM pg_type WHERE typname='SCHEDULED_TIME'"
  gate "schedulePackage gone"        0 "SELECT count(*) FROM information_schema.columns WHERE table_name='Schedule' AND column_name='schedulePackage'"
  gate "overlap constraint present"  1 "SELECT count(*) FROM pg_constraint WHERE conrelid='\"Schedule\"'::regclass AND conname='Schedule_no_overlapping_sailings'"
  gate "day/startsAt CHECK present"  1 "SELECT count(*) FROM pg_constraint WHERE conrelid='\"Schedule\"'::regclass AND conname='Schedule_day_matches_startsAt'"

  # The governance check: schema.prisma and the database must agree completely.
  # Anything printed here is drift the next `db push` would silently apply.
  step "Drift check — must be empty"
  mkdir -p .migrate-tmp
  node_ npx prisma migrate diff --from-url "$URL" \
      --to-schema-datamodel prisma/schema.prisma --script > .migrate-tmp/drift.sql 2>/dev/null || true
  if grep -qE '^[^-]' .migrate-tmp/drift.sql 2>/dev/null; then
    red "  DRIFT — the database does not match schema.prisma:"
    grep -E '^[^-]' .migrate-tmp/drift.sql | sed 's/^/    /'
    GATE_FAIL=1
  else
    grn "  ok    no drift"
  fi

  step "Result"
  if [[ $GATE_FAIL -eq 0 ]]; then
    grn "MIGRATED — $HOSTPART/$DBNAME matches schema.prisma and every invariant holds."
    echo ""
    echo "Applied steps:"
    psql_ -X -c "SELECT name, left(checksum,8) AS sum, applied_at::timestamp(0), note FROM $LEDGER ORDER BY applied_at, name;"
  else
    red "FINISHED WITH FAILURES — see above."; exit 1
  fi
else
  step "Plan complete"
  ylw "Nothing was written. Re-run without --plan to apply."
fi
