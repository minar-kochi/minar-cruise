#!/usr/bin/env bash
#
# prod-audit.sh — restore a production dump into a scratch database, run the real
# migration chain against it, audit the result, and quarantine test rows with a
# reversible journal.
#
#   bash scripts/prod-audit.sh                       # everything, newest backup
#   bash scripts/prod-audit.sh --from clone          # the ~2 min loop
#   bash scripts/prod-audit.sh --only audit
#   bash scripts/prod-audit.sh --quarantine h1       # actually delete (journalled)
#   bash scripts/prod-audit.sh --revert <RUN_ID>     # put the rows back
#
# Runs on the HOST. It drives two containers: psql/pg_dump in minar-postgres and
# tsx/prisma in minar-dev. Nothing here ever touches a remote database — the
# target is parsed and re-asserted from the SERVER at every destructive step.
#
#
# ## Why two databases
#
#   prodcopy_raw   the dump, restored and UNMIGRATED. Marked datistemplate, so
#                  `DROP DATABASE` refuses until that is deliberately cleared.
#   prodcopy       a `CREATE DATABASE ... TEMPLATE prodcopy_raw` clone. ~1s,
#                  because it is a directory copy. This is the reset button.
#
# Re-streaming the 6.2M plain dump through psql costs ~45s and rebuilds 38
# indexes and 14 foreign keys every time. For a loop that is the difference
# between a 2-second and a 45-second reset, so the expensive parse happens once
# per dump file and is skipped afterwards on a sha256 match.
#
# Neither name is `myapp` (the dev database) and neither ends in `_test` (that
# namespace belongs to tests/setup/db-guard.ts and tests/setup-test-db.sh, which
# both refuse anything else). Both are reachable as plain `localhost:5432` from
# inside minar-dev, because postgres shares that container's network namespace —
# which is what keeps the "localhost" guards in prisma/seed.ts happy. What keeps
# those scripts away from prodcopy is simply that this pipeline never calls them.
#
# NOTE: prisma/sql/2026-08-decouple-slots/rehearse.sh also uses the name
# `prodcopy` and drops it unconditionally. Set AUDIT_DB=prodaudit if both may run.
set -euo pipefail

cd "$(dirname "$0")/.."                                    # -> minar-cruise/
REPO="$PWD"
WS="$(cd .. && pwd)"                                       # the workspace root

PG_CONTAINER="${MINAR_PG_CONTAINER:-minar-postgres}"
NODE_CONTAINER="${MINAR_NODE_CONTAINER:-minar-dev}"
PG_USER="${PG_USER:-myuser}"
AUDIT_DB="${AUDIT_DB:-prodcopy}"
RAW_DB="${RAW_DB:-${AUDIT_DB}_raw}"

red()  { printf '\033[31m%s\033[0m\n' "$*"; }
grn()  { printf '\033[32m%s\033[0m\n' "$*"; }
ylw()  { printf '\033[33m%s\033[0m\n' "$*"; }
step() { printf '\n\033[1;36m===== %s =====\033[0m\n' "$*"; }
die()  { red "ABORT: $*"; exit 1; }

# ---------------------------------------------------------------- arguments
BACKUP_DIR=""
FROM_PHASE=""
ONLY_PHASE=""
QUARANTINE=""
REVERT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup)     BACKUP_DIR="$2"; shift 2 ;;
    --db)         AUDIT_DB="$2"; RAW_DB="${AUDIT_DB}_raw"; shift 2 ;;
    --from)       FROM_PHASE="$2"; shift 2 ;;
    --only)       ONLY_PHASE="$2"; shift 2 ;;
    --quarantine) QUARANTINE="$2"; shift 2 ;;
    --revert)     REVERT="$2"; shift 2 ;;
    -h|--help)    sed -n '2,40p' "$0"; exit 0 ;;
    *)            die "unknown argument: $1" ;;
  esac
done

# Newest backup directory that actually has a db.sql in it. The bare `ls | tail`
# would pick 2026-08-30_08-26-26, which is an empty directory left behind by a
# failed run.
if [[ -z "$BACKUP_DIR" ]]; then
  BACKUP_DIR="$(find "$REPO/backup" -mindepth 2 -maxdepth 2 -name db.sql \
                 -exec dirname {} \; 2>/dev/null | sort | tail -1)"
fi
[[ -n "$BACKUP_DIR" && -f "$BACKUP_DIR/db.sql" ]] \
  || die "no db.sql found. Pass --backup <dir>."
DUMP="$BACKUP_DIR/db.sql"
DUMP_SHA="$(shasum -a 256 "$DUMP" | cut -d' ' -f1)"

RUN_ID="$(basename "$BACKUP_DIR")__$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$WS/.prod-audit/$RUN_ID"
CACHE="$WS/.prod-audit/_cache"
mkdir -p "$OUT/audit" "$CACHE"

# ------------------------------------------------------------------ helpers
# -X so a stray ~/.psqlrc cannot change output formatting mid-pipeline.
pg()   { docker exec    "$PG_CONTAINER" psql -X -v ON_ERROR_STOP=1 -U "$PG_USER" "$@"; }
pgi()  { docker exec -i "$PG_CONTAINER" psql -X -v ON_ERROR_STOP=1 -U "$PG_USER" "$@"; }
pgq()  { docker exec    "$PG_CONTAINER" psql -X -qtA -U "$PG_USER" -d "$1" -c "$2"; }
pgqd() { pgq postgres "$1"; }

# Ask the SERVER what database it is on before anything destructive. migrate.sh
# does the same, for the reason its comment gives: the Prisma CLI loads .env and
# that BEATS an inline DATABASE_URL, so a command "aimed" elsewhere has been
# observed running against the dev database instead.
assert_db() {
  local want="$1" got
  got="$(pgq "$want" 'SELECT current_database()')" || die "cannot reach $want"
  [[ "$got" == "$want" ]] || die "expected database '$want', server said '$got'"
  case "$got" in
    myapp|postgres|template0|template1) die "refusing to operate on '$got'" ;;
    *_test) die "refusing to operate on '$got': that name belongs to the vitest harness" ;;
  esac
}

kill_sessions() {
  pg -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity
                      WHERE datname IN ('$AUDIT_DB','$RAW_DB') AND pid <> pg_backend_pid();" \
    >/dev/null
}

phase_enabled() {
  local name="$1"
  if [[ -n "$ONLY_PHASE" ]]; then [[ "$ONLY_PHASE" == "$name" ]]; return; fi
  if [[ -n "$FROM_PHASE" ]]; then
    case "$FROM_PHASE" in
      up)              return 0 ;;
      preflight)       [[ "$name" != up ]] ;;
      seed-raw)        [[ "$name" != up && "$name" != preflight ]] ;;
      clone)           [[ "$name" != up && "$name" != preflight && "$name" != seed-raw ]] ;;
      amenities-dump)  [[ "$name" != up && "$name" != preflight && "$name" != seed-raw && "$name" != clone ]] ;;
      plan)            [[ "$name" == plan || "$name" == migrate || "$name" == amenities-apply || "$name" == audit || "$name" == quarantine || "$name" == export ]] ;;
      migrate)         [[ "$name" == migrate || "$name" == amenities-apply || "$name" == audit || "$name" == quarantine || "$name" == export ]] ;;
      audit)           [[ "$name" == audit || "$name" == quarantine || "$name" == export ]] ;;
      quarantine)      [[ "$name" == quarantine || "$name" == export ]] ;;
      export)          [[ "$name" == export ]] ;;
      *) die "unknown --from phase: $FROM_PHASE" ;;
    esac
  fi
}

echo "run       $RUN_ID"
echo "backup    $BACKUP_DIR"
echo "sha256    $DUMP_SHA"
echo "target    $PG_CONTAINER:$AUDIT_DB  (template: $RAW_DB)"
echo "artifacts $OUT"

# =========================================================== revert (standalone)
# Driven entirely by the journal: it stores the WHOLE row as jsonb, so
# jsonb_populate_record can rebuild it without a column list. Deletions ran
# children-first, so re-inserts walk the journal in reverse.
if [[ -n "$REVERT" ]]; then
  step "revert $REVERT"
  assert_db "$AUDIT_DB"
  docker exec -i "$PG_CONTAINER" psql -X -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$AUDIT_DB" <<SQL
SET TIME ZONE 'UTC';
DO \$\$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT kind, table_name, pk, "row" FROM quarantine.journal
            WHERE run_id = '$REVERT' ORDER BY seq DESC
  LOOP
    IF r.kind = 'delete' THEN
      EXECUTE format(
        'INSERT INTO public.%I SELECT (jsonb_populate_record(NULL::public.%I, \$1)).* '
        'ON CONFLICT DO NOTHING', r.table_name, r.table_name) USING r."row";
    ELSE
      EXECUTE format('UPDATE public.%I SET "bookingId" = \$1 WHERE id = \$2',
                     r.table_name) USING r."row"->>'bookingId', r.pk->>'id';
    END IF;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'reverted % journal entries', n;
END \$\$;
SQL
  grn "reverted."
  exit 0
fi

# ================================================================== phase: up
if phase_enabled up; then
  step "up"
  ( cd "$WS/.orbstack" && make up >/dev/null )
  docker exec "$PG_CONTAINER" pg_isready -U "$PG_USER" >/dev/null || die "postgres not ready"
  grn "stack up."
fi

# =========================================================== phase: preflight
# Read-only. Nothing below writes until these pass.
if phase_enabled preflight; then
  step "preflight"

  # 1. The dump must be complete. A truncated dump restores "successfully" with
  #    short tables if ON_ERROR_STOP is ever relaxed, so check the trailer.
  grep -q 'PostgreSQL database dump complete' "$DUMP" \
    || die "$DUMP has no completion trailer — it is truncated."
  echo "  trailer present"

  # 2. Statement-verb allow-list. Anything statement-initial OUTSIDE a COPY block
  #    that is not on this list is a structure this sanitiser was not written for,
  #    and silently restoring it would be worse than refusing.
  awk '
    /^COPY .* FROM stdin;$/ { c=1; next }
    c && $0 == "\\."        { c=0; next }
    c                       { next }
    /^[A-Z\\]/ {
      if ($0 ~ /^SET /)                            next
      if ($0 ~ /^SELECT pg_catalog\.set_config\(/) next
      if ($0 ~ /^CREATE TYPE /)                    next
      if ($0 ~ /^CREATE TABLE /)                   next
      if ($0 ~ /^CREATE (UNIQUE )?INDEX /)         next
      if ($0 ~ /^ALTER TABLE ONLY /)               next
      if ($0 ~ /^COPY /)                           next
      if ($0 ~ /^\\(un)?restrict /)                next
      printf("  UNEXPECTED at line %d: %.90s\n", NR, $0) > "/dev/stderr"; bad++
    }
    END { if (bad) exit 1 }
  ' "$DUMP" || die "dump contains structures this pipeline does not handle (above)"
  echo "  statement verbs all known"

  # 3. Syntax PG16 cannot parse even inside an allowed verb.
  if grep -nEi 'GENERATED +ALWAYS +AS +\(.*\) +VIRTUAL|NOT +ENFORCED|uuidv7 *\(|WITHOUT +OVERLAPS|PERIOD +FOR +|json_table *\(|WHEN +NOT +MATCHED +BY +SOURCE' "$DUMP"; then
    die "dump uses PG17/18-only syntax (above). This server cannot parse it."
  fi
  echo "  no PG17/18-only syntax"

  # 4. Which GUCs does THIS server not know? Asked of pg_settings rather than
  #    hard-coded against a version table, so it stays correct if the image is
  #    bumped. On PG16 vs a pg_dump 18 file the answer is `transaction_timeout`.
  GUCS="$(awk '
    /^COPY .* FROM stdin;$/ { c=1; next }
    c && $0 == "\\."        { c=0; next }
    c                       { next }
    /^SET [a-z_]+ = /       { print $2 }
  ' "$DUMP" | sort -u)"
  VALS="$(printf "('%s')," $GUCS | sed 's/,$//')"
  UNKNOWN="$(pgqd "SELECT coalesce(string_agg(g,'|'),'') FROM (VALUES $VALS) v(g)
                    WHERE g NOT IN (SELECT name FROM pg_settings)")"
  echo "  GUCs unknown to this server: ${UNKNOWN:-<none>}"

  # 5. psql >= 16.10 understands \restrict / \unrestrict. Keep them when it does:
  #    they are what stops a hostile COPY payload injecting meta-commands.
  PSQLV="$(docker exec "$PG_CONTAINER" psql --version | awk '{print $3}')"
  STRIP_RESTRICT="$(pgqd "SELECT CASE WHEN string_to_array('$PSQLV','.')::int[] < ARRAY[16,10]
                               THEN 1 ELSE 0 END")"
  echo "  psql $PSQLV  (strip \\restrict: $STRIP_RESTRICT)"

  printf '%s\n' "$UNKNOWN"        > "$OUT/.unknown-gucs"
  printf '%s\n' "$STRIP_RESTRICT" > "$OUT/.strip-restrict"
  grn "preflight ok."
fi
UNKNOWN="$(cat "$OUT/.unknown-gucs" 2>/dev/null || echo '')"
STRIP_RESTRICT="$(cat "$OUT/.strip-restrict" 2>/dev/null || echo 0)"

# ============================================================ phase: seed-raw
# DESTRUCTIVE: drops and rebuilds the template. Skipped when the template
# already exists and records this dump's sha256.
if phase_enabled seed-raw; then
  step "seed-raw  (restore $DUMP -> $RAW_DB)"
  HAVE_SHA="$(pgqd "SELECT 1 FROM pg_database WHERE datname='$RAW_DB'" 2>/dev/null || echo '')"
  CUR_SHA=""
  if [[ -n "$HAVE_SHA" ]]; then
    CUR_SHA="$(pgq "$RAW_DB" "SELECT v FROM quarantine.meta WHERE k='dump_sha'" 2>/dev/null || echo '')"
  fi

  if [[ "$CUR_SHA" == "$DUMP_SHA" ]]; then
    ylw "  template already holds this exact dump (sha match) — skipping the 45s parse."
  else
    kill_sessions
    pg -d postgres \
      -c "DROP DATABASE IF EXISTS \"$AUDIT_DB\" WITH (FORCE);" \
      -c "UPDATE pg_database SET datistemplate = false WHERE datname = '$RAW_DB';" >/dev/null
    pg -d postgres -c "DROP DATABASE IF EXISTS \"$RAW_DB\" WITH (FORCE);" >/dev/null
    # No TEMPLATE clause: inherit template1's encoding/collation, which is what
    # myapp and minar_test have. TEMPLATE template0 without explicit LC_* would
    # sort differently from the rest of the stack.
    pg -d postgres -c "CREATE DATABASE \"$RAW_DB\" OWNER $PG_USER;" >/dev/null
    echo "  created $RAW_DB"

    # Rewrite offending lines as COMMENTS rather than deleting them, so psql's
    # error line numbers still map onto the original db.sql with `sed -n '<n>p'`.
    awk -v drop="$UNKNOWN" -v striprestrict="$STRIP_RESTRICT" '
      BEGIN { if (drop != "") re = "^SET (" drop ") =" }
      /^COPY .* FROM stdin;$/ { c=1; print; next }
      c && $0 == "\\."        { c=0; print; next }
      c                       { print; next }
      re != "" && $0 ~ re     { print "-- [sanitised: GUC unknown to this server] " $0; next }
      striprestrict == "1" && /^\\(un)?restrict / { print "-- [sanitised: psql too old] " $0; next }
      { print }
    ' "$DUMP" \
    | docker exec -i "$PG_CONTAINER" psql -X -q --single-transaction \
        -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$RAW_DB" \
      || die "restore failed — $RAW_DB is empty (--single-transaction rolled it back)"

    # Provenance travels WITH the database, so every clone self-documents.
    pg -d "$RAW_DB" \
      -c "CREATE SCHEMA IF NOT EXISTS quarantine;" \
      -c "CREATE TABLE IF NOT EXISTS quarantine.meta (k text PRIMARY KEY, v text);" \
      -c "INSERT INTO quarantine.meta VALUES ('dump_sha','$DUMP_SHA'),
                                              ('dump_dir','$BACKUP_DIR'),
                                              ('restored_at', now()::text)
           ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;" >/dev/null

    # --- assertions ------------------------------------------------------
    SHAPE="$(pgq "$RAW_DB" "SELECT format('tables=%s types=%s indexes=%s fks=%s',
        (SELECT count(*) FROM information_schema.tables WHERE table_schema='public'),
        (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
          WHERE n.nspname='public' AND t.typtype='e'),
        (SELECT count(*) FROM pg_indexes WHERE schemaname='public'),
        (SELECT count(*) FROM pg_constraint WHERE contype='f'))")"
    echo "  $SHAPE"

    NAIVE="$(pgq "$RAW_DB" "SELECT count(*) FROM information_schema.columns
                             WHERE table_schema='public'
                               AND data_type='timestamp without time zone'")"
    LEGACY="$(pgq "$RAW_DB" "SELECT count(*) FROM information_schema.columns
                              WHERE table_name='Schedule' AND column_name='fromTime'")"
    echo "  naive timestamp columns: $NAIVE   Schedule.fromTime present: $LEGACY"
    [[ "$LEGACY" == "1" ]] || die "restored database is not STATE=LEGACY — wrong dump?"
    [[ "$NAIVE" == "23" ]] || ylw "  expected 23 naive timestamp columns, found $NAIVE"

    pgq "$RAW_DB" "SELECT string_agg(relname||'='||n, ' ' ORDER BY relname) FROM (
        SELECT c.relname, (xpath('/row/c/text()',
          query_to_xml(format('SELECT count(*) AS c FROM public.%I', c.relname),
                       false, true, '')))[1]::text::bigint AS n
        FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
        WHERE ns.nspname='public' AND c.relkind='r') t" | tee "$OUT/audit/A0-rowcounts.txt"

    # datistemplate=true makes DROP DATABASE refuse until deliberately cleared.
    pg -d postgres -c "UPDATE pg_database SET datistemplate = true WHERE datname = '$RAW_DB';" >/dev/null

    # A PG16-NATIVE dump, unlike the pg18 db.dump in backup/. Survives `make clean`,
    # which deletes the postgres_data volume and the template with it.
    docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -Fc --no-owner --no-privileges "$RAW_DB" \
      > "$CACHE/${RAW_DB}-${DUMP_SHA:0:12}.dump"
    echo "  off-volume copy: $CACHE/${RAW_DB}-${DUMP_SHA:0:12}.dump"
  fi
  grn "seed-raw ok."
fi

# =============================================================== phase: clone
# DESTRUCTIVE to $AUDIT_DB only. This is the reset button; ~1s.
if phase_enabled clone; then
  step "clone  ($RAW_DB -> $AUDIT_DB)"
  # Not optional: CREATE DATABASE ... TEMPLATE fails with 55006 if ANY session
  # holds the template open, and Prisma Studio or a stray psql will do that.
  kill_sessions
  pg -d postgres -c "DROP DATABASE IF EXISTS \"$AUDIT_DB\" WITH (FORCE);" >/dev/null
  pg -d postgres -c "CREATE DATABASE \"$AUDIT_DB\" TEMPLATE \"$RAW_DB\" OWNER $PG_USER;" >/dev/null
  assert_db "$AUDIT_DB"
  grn "clone ok."
fi

# ------------------------------------------------------ run things in minar-dev
# Aim Prisma/tsx at the audit database EXPLICITLY. These containers have the real
# .env mounted and dotenv will not overwrite an already-set key, so the -e flags
# win — but the scripts below re-assert current_database() anyway.
node_run() {
  docker exec --user node -w /workspace/minar-cruise \
    -e DATABASE_URL="$1" -e DIRECT_URL="$1" \
    "$NODE_CONTAINER" "${@:2}"
}
URL="postgresql://$PG_USER:mypassword@localhost:5432/$AUDIT_DB"

# ====================================================== phase: amenities-dump
# THE ONLY WINDOW for this. migrate.sh step 10 catches the database up to
# baseline-2026-08.prisma, which replaces `Amenities.description String[]` with
# the AmenityItem table — so the catch-up DROPS that column and its 36 bullets of
# copy. migrate.sh does not save them. On production that is every package's
# amenity list going blank, silently.
if phase_enabled amenities-dump; then
  step "amenities-dump  (before catchup-baseline destroys Amenities.description)"
  assert_db "$AUDIT_DB"
  node_run "$URL" npx tsx prisma/seeder/backfillPackageConfig.ts dump 2>&1 \
    | tee "$OUT/05-amenities-dump.txt"
  # backfillPackageConfig.ts writes to ONE fixed path. A stale dump taken from
  # myapp would otherwise be applied to this database without complaint, so copy
  # it into the run directory as the provenance record.
  cp prisma/seeder/.amenities-dump.json "$OUT/amenities-dump.json"
  grn "amenities-dump ok -> $OUT/amenities-dump.json"
fi

# ================================================================ phase: plan
if phase_enabled plan; then
  step "plan  (writes nothing)"
  ( cd "$WS/.orbstack" && make db-migrate-plan DB="$AUDIT_DB" ) 2>&1 | tee "$OUT/10-plan.txt"
  grep -q 'Detected state: LEGACY' "$OUT/10-plan.txt" \
    || ylw "  NOTE: state is not LEGACY — the clone may already be migrated."
  # Step 5 of the chain. Without it, step 4 corrects fromTime STRINGS that step 3
  # already read, and step 7 drops the strings — freezing the uncorrected
  # instants. That is exactly how the 960-minute phantom sailing survived every
  # invariant check. Its absence means someone edited migrate.sh.
  grep -q 'tz-backfill-2' "$OUT/10-plan.txt" \
    || die "the plan has no second backfill pass. Refusing to continue."
  grn "plan ok."
fi

# ============================================================= phase: migrate
# DESTRUCTIVE and partly IRREVERSIBLE inside. Safe here only because $AUDIT_DB is
# a template clone: the recovery for ANY failure is re-clone (~1s).
if phase_enabled migrate; then
  step "migrate"
  assert_db "$AUDIT_DB"
  ( cd "$WS/.orbstack" && make db-migrate DB="$AUDIT_DB" ) 2>&1 | tee "$OUT/20-migrate.txt" \
    || die "migration failed — see $OUT/20-migrate.txt. Recovery: --from clone"

  # The single highest-value assertion in this whole pipeline. 240 = the typo fix
  # reached the instants; 960 = the second backfill did not carry it, and
  # everything downstream is untrustworthy.
  PHANTOM="$(pgq "$AUDIT_DB" "SELECT coalesce(
      (SELECT (EXTRACT(EPOCH FROM (\"endsAt\"-\"startsAt\"))/60)::int
         FROM \"Schedule\" WHERE id='cmggbnj850069o90kqaibjw7y'), -1)")"
  case "$PHANTOM" in
    240) grn "  typo-fix schedule is 240 min — second backfill carried it." ;;
    -1)  ylw "  typo-fix schedule not present (deleted by an overlap resolution?)" ;;
    *)   die "typo-fix schedule is ${PHANTOM} min, expected 240. The second backfill did not run." ;;
  esac
  grep -q 'no drift' "$OUT/20-migrate.txt" || ylw "  drift check did not report clean"
  grn "migrate ok."
fi

# ====================================================== phase: amenities-apply
if phase_enabled amenities-apply || phase_enabled migrate; then
  step "amenities-apply"
  assert_db "$AUDIT_DB"
  # This script deliberately has NO localhost guard — it is meant to be pointed at
  # production — so assert_db above is the only thing standing between it and the
  # wrong database. Dry run first, into the log, then commit.
  node_run "$URL" npx tsx prisma/seeder/backfillPackageConfig.ts apply 2>&1 \
    | tee "$OUT/25-amenities-dryrun.txt" >/dev/null
  node_run "$URL" npx tsx prisma/seeder/backfillPackageConfig.ts apply --commit 2>&1 \
    | tee "$OUT/26-amenities-apply.txt" | tail -5
  ITEMS="$(pgq "$AUDIT_DB" 'SELECT count(*) FROM "AmenityItem"')"
  echo "  AmenityItem rows: $ITEMS"
  [[ "$ITEMS" -gt 0 ]] || die "AmenityItem is empty — the amenity copy was lost."
  grn "amenities-apply ok."
fi

# =============================================================== phase: audit
# All read-only. Runs with TIME ZONE UTC so every rendered timestamp in the
# artifacts is unambiguous regardless of who runs it from where.
if phase_enabled audit; then
  step "audit"
  assert_db "$AUDIT_DB"

  echo "  A1  tz invariants (prisma/sql/2026-08-tz/002_verify.sql)"
  { echo "SET TIME ZONE 'UTC';"; cat prisma/sql/2026-08-tz/002_verify.sql; } \
    | docker exec -i "$PG_CONTAINER" psql -X -U "$PG_USER" -d "$AUDIT_DB" \
    > "$OUT/audit/A1-tz-invariants.txt" 2>&1 || true

  echo "  A2  mismatched bookings"
  # Runs against the MIGRATED copy. It used to need a pre-migration clone,
  # because it selected s."schedulePackage" which 006_contract.sql drops; that
  # column has since been replaced by the sailing's IST departure window, and the
  # script now reads startsAt/endsAt and so REQUIRES the migrated shape.
  #
  # Pinned to UTC like every other cell here for reproducible artifacts. That is
  # safe only because the script itself says AT TIME ZONE 'Asia/Kolkata' on every
  # date: before it did, its answer moved with the session timezone (416 rows
  # under UTC vs 437 under Asia/Kolkata vs 173 under America/Los_Angeles) and a
  # genuine same-day booking could be mis-flagged as one in the past.
  { echo "SET TIME ZONE 'UTC';"; cat scripts/audit-mismatched-bookings.sql; } \
    | docker exec -i "$PG_CONTAINER" psql -X -U "$PG_USER" -d "$AUDIT_DB" \
    > "$OUT/audit/A2-mismatched.txt" 2>&1 || true

  echo "  A3-A15  battery (scripts/audit-battery.sql)"
  { echo "SET TIME ZONE 'UTC';"; cat scripts/audit-battery.sql; } \
    | docker exec -i "$PG_CONTAINER" psql -X -U "$PG_USER" -d "$AUDIT_DB" \
    > "$OUT/audit/A3-A15-battery.txt" 2>&1 || true

  # --- the gates, extracted as scalars so failure is machine-readable ---
  G_OVERLAP="$(pgq "$AUDIT_DB" "SELECT count(*) FROM \"Schedule\" a JOIN \"Schedule\" b
      ON a.id<b.id AND tstzrange(a.\"startsAt\",a.\"endsAt\",'[)') && tstzrange(b.\"startsAt\",b.\"endsAt\",'[)')")"
  G_DAY="$(pgq "$AUDIT_DB" "SELECT count(*) FROM \"Schedule\" WHERE \"startsAt\" IS NOT NULL
      AND (\"startsAt\" AT TIME ZONE 'Asia/Kolkata')::date <> day")"
  G_NULLSTATUS="$(pgq "$AUDIT_DB" "SELECT count(*) FROM \"Booking\" WHERE status IS NULL")"
  G_NODEP="$(pgq "$AUDIT_DB" "SELECT count(*) FROM \"Booking\" b JOIN \"Schedule\" s ON s.id=b.\"scheduleId\"
      WHERE s.\"startsAt\" IS NULL OR s.\"endsAt\" IS NULL")"
  G_DUPEV="$(pgq "$AUDIT_DB" "SELECT count(*) FROM (SELECT \"eventId\" FROM \"Events\" GROUP BY 1 HAVING count(*)>1) d")"
  G_MIDNIGHT="$(pgq "$AUDIT_DB" "SELECT count(*) FROM \"Schedule\" WHERE \"startsAt\" IS NOT NULL
      AND ((\"endsAt\" - interval '1 microsecond') AT TIME ZONE 'Asia/Kolkata')::date <> day")"

  printf '  %-34s %s\n' "overlapping pairs"            "$G_OVERLAP"
  printf '  %-34s %s\n' "day <> startsAt (IST)"        "$G_DAY"
  printf '  %-34s %s\n' "Booking.status NULL"          "$G_NULLSTATUS"
  printf '  %-34s %s\n' "bookings with no departure"   "$G_NODEP"
  printf '  %-34s %s\n' "duplicate eventIds"           "$G_DUPEV"
  printf '  %-34s %s\n' "sailings crossing IST midnight" "$G_MIDNIGHT"

  GATE_FAIL=0
  for g in "$G_OVERLAP" "$G_DAY" "$G_NULLSTATUS" "$G_NODEP" "$G_DUPEV" "$G_MIDNIGHT"; do
    [[ "$g" == "0" ]] || GATE_FAIL=1
  done

  # A8 is reported, not gated: it detects a defect in the migration SQL rather
  # than in the data, and the pipeline should finish and say so.
  A8="$(pgq "$AUDIT_DB" "SELECT format('checked=%s correct=%s off_by_100x=%s',
      count(*),
      count(*) FILTER (WHERE b.\"quotedTotalPaise\" = (e.payload->'order'->'entity'->>'amount_paid')::bigint),
      count(*) FILTER (WHERE b.\"quotedTotalPaise\"*100 = (e.payload->'order'->'entity'->>'amount_paid')::bigint))
    FROM \"Booking\" b JOIN \"Events\" e ON e.\"bookingId\"=b.id
    WHERE b.\"quotedTotalPaise\" IS NOT NULL
      AND e.payload->'order'->'entity'->>'amount_paid' IS NOT NULL")"
  printf '  %-34s %s\n' "A8 quotedTotalPaise units" "$A8"
  case "$A8" in
    *correct=0*) ylw "  A8: quotedTotalPaise does not match Razorpay's amount_paid on ANY row." ;;
    *off_by_100x=0*) ;;
    *) ylw "  A8: some rows are 100x out — the rupee/paise conversion is incomplete." ;;
  esac

  if [[ $GATE_FAIL -ne 0 ]]; then
    red "  one or more GATES failed — see $OUT/audit/"
  else
    grn "audit ok — every gate 0."
  fi
fi

# ========================================================== phase: quarantine
if phase_enabled quarantine; then
  step "quarantine  (${QUARANTINE:-report only})"
  assert_db "$AUDIT_DB"
  H1=off; H11=off
  case ",${QUARANTINE}," in *,h1,*)  H1=on  ;; esac
  case ",${QUARANTINE}," in *,h11,*) H11=on ;; esac
  [[ "$H1" == on || "$H11" == on ]] && ylw "  DELETING (journalled, reversible with --revert $RUN_ID)"

  { echo "\\set run_id '$RUN_ID'"
    echo "\\set apply_h1 $H1"
    echo "\\set apply_h11 $H11"
    cat scripts/quarantine.sql
  } | docker exec -i "$PG_CONTAINER" psql -X -U "$PG_USER" -d "$AUDIT_DB" \
    | tee "$OUT/audit/Q-quarantine.txt" | tail -30
  grn "quarantine ok."
fi

# ============================================================== phase: export
if phase_enabled export; then
  step "export"
  assert_db "$AUDIT_DB"
  pgq "$AUDIT_DB" "
    SELECT jsonb_pretty(jsonb_build_object(
      'schemaVersion', 1,
      'runId',      '$RUN_ID',
      'finishedAt', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
      'source', jsonb_build_object(
         'backupDir','$BACKUP_DIR', 'dumpFile','db.sql', 'dumpSha256','$DUMP_SHA'),
      'target', jsonb_build_object(
         'container','$PG_CONTAINER','database',current_database(),'template','$RAW_DB',
         'serverVersion',current_setting('server_version')),
      'migration', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.applied_at)
                      FROM minar.migration m),
      'countsByHeuristic', coalesce((SELECT jsonb_object_agg(heuristic, n) FROM
          (SELECT heuristic, count(*) n FROM quarantine.journal
            WHERE run_id='$RUN_ID' GROUP BY 1) t), '{}'::jsonb),
      'deletions', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'seq',seq,'kind',kind,'table',table_name,'pk',pk,'row',\"row\",
          'heuristic',heuristic,'confidence',confidence,
          'deletedAt',to_char(deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'))
          ORDER BY seq)
        FROM quarantine.journal WHERE run_id='$RUN_ID'), '[]'::jsonb)
    ))" > "$OUT/journal.json"
  echo "  $(wc -c < "$OUT/journal.json") bytes -> $OUT/journal.json"
  grn "export ok."
fi

echo
grn "done. artifacts: $OUT"
echo "  reset and re-run:  bash scripts/prod-audit.sh --from clone"
echo "  put rows back:     bash scripts/prod-audit.sh --revert $RUN_ID"
