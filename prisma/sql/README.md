# Database migrations

There is no `prisma/migrations` directory. Schema shape comes from
`prisma/schema.prisma`, and everything Prisma cannot express — CHECK constraints,
the overlap EXCLUDE, data backfills — lives in the dated directories here.

**One command applies all of it, to any database, from whatever state it is in:**

```sh
pnpm db:migrate "postgres://user:pw@host:5432/dbname"
pnpm db:migrate                 # uses $DATABASE_URL
pnpm db:migrate:plan "$URL"     # print what would run, write nothing
```

From this workspace the host has no node or psql on purpose, so point it at the
containers:

```sh
MINAR_PG_CONTAINER=minar-postgres MINAR_NODE_CONTAINER=minar-dev \
  pnpm db:migrate "postgresql://myuser:mypassword@localhost:5432/myapp"
```

## What it guarantees

**Idempotent.** Every step is recorded in `minar.migration` with the sha256 of
the file that produced it. Running it twice applies nothing the second time;
running it after someone edits an applied file says so rather than diverging
silently. The ledger is in its own `minar` schema because Prisma reconciles
`public` against `schema.prisma` and drops what it does not recognise — including,
once, the ledger recording the migration.

**State-detecting.** It reads the target and runs only what is missing:

| State | Detected by | What runs |
|---|---|---|
| `EMPTY` | no `Schedule` table | `db push`, then the constraints `db push` cannot express, then seed |
| `LEGACY` | `Schedule.fromTime` exists | the whole chain |
| `POST_TZ` | `Schedule.schedulePackage` exists | the decouple-slots half |
| `CONTRACTED` | neither | the later additive steps (`2026-09-event-packages/`, `2026-10-checkout-leads/`), then verification |

A run interrupted anywhere is resumed by running it again — state detection
alone recovers it even with the ledger missing entirely.

**Gated.** Numeric invariant checks run before each irreversible step and abort
the whole run if any fails, so a failure leaves the database in the additive
expand/backfill state with nothing lost. Immediately before
`006_contract.sql` it takes its own `pg_dump` into `backup/<timestamp>/` and
refuses to continue unless the dump has pg_dump's completion trailer — a
truncated dump is not a restore point.

**Verified.** It finishes with a `prisma migrate diff` and fails if the database
and `schema.prisma` disagree at all.

## The two steps that are easy to omit and impossible to notice

Both are encoded in the script; this is why.

1. **The backfill runs TWICE.** `2026-08-tz/002_resolve_known_typos.sql` corrects
   `fromTime` *strings* that the first pass has already read, and
   `003_timestamptz.sql` then drops the strings — so without a second pass the
   correction never reaches `startsAt`/`endsAt`. That left a 960-minute phantom
   sailing on `cmggbnj850069o90kqaibjw7y` which passed every invariant (960 <
   `MAX_SAILING_MINUTES` 1440, `endsAt > startsAt`, `day` agreeing with
   `startsAt`) and was only found when an overlap constraint tripped over it.

2. **The mid-chain catch-up targets `baseline-2026-08.prisma`, not
   `schema.prisma`.** The baseline still has `schedulePackage`, which
   `003_backfill_closures.sql` reads to convert BLOCKED slot markers into
   closures. Catching up to the current schema first drops the column and every
   marker becomes unconvertible — silently, because it simply would not be there.
   The script refuses the catch-up outright if the generated SQL would drop
   `schedulePackage`, `fromTime` or `toTime`.

## Rehearsing against real production data

Before running against anything real, walk a restored production dump through the
whole chain and assert the result:

```sh
bash prisma/sql/2026-08-decouple-slots/rehearse.sh
```

It creates and destroys one scratch database, refuses to touch `myapp` /
`minar_test` / anything named `*_test`, and asserts 15 counts plus four
behavioural proofs — including that two departures for one package on one day now
store, and that an overlap is refused whatever its date.

## Directories

| Directory | What it is |
|---|---|
| `2026-08-tz/` | Time strings → UTC instants. Contract step drops `fromTime`/`toTime`. |
| `2026-08-events-unique/` | Dedupes `Events.eventId` so the UNIQUE index can build. |
| `2026-08-decouple-slots/` | Removes `SCHEDULED_TIME` and the one-sailing-per-slot cap; adds `BOOKING_STATUS` and the global overlap EXCLUDE. |
| `2026-08-schedule-overlap/` | **Superseded.** Never applied to production and never can be — it aborts on historical overlaps. `2026-08-decouple-slots/006_contract.sql` replaces it. `tests/setup-test-db.sh` applies it only to exercise the same replacement production performs. |
| `2026-09-event-packages/` | Adds `Package.onlyScheduledSailings`; adds `showInCarousel`/`showInSpecialSection`, backfilled from `packageType`, then drops `packageType`. Runs before the full chain's schema catch-up (which would drop `packageType` before the backfill read it), and on its own for `CONTRACTED` databases. |
| `2026-10-checkout-leads/` | Adds `LEAD_STATUS` and the `Booking` columns behind Admin > Leads: when a checkout was abandoned and why (001), the admin's follow-up (001), when to call back plus how many calls so far (002), and the `CallListEntry` table for people added from Admin > Customers (003). Additive only; runs in either path. |
| `baseline-2026-08.prisma` | Frozen "before" schema. Do not edit. See its header. |

## After production is migrated

The chain is one-shot. Once production reports `CONTRACTED` and the drift check
is empty, `2026-08-tz/`, `2026-08-decouple-slots/`, `2026-08-schedule-overlap/`
and `baseline-2026-08.prisma` can all be deleted together, and `migrate.sh`
reduced to its `EMPTY` path, the constraint files and the post-contract
additive steps.
