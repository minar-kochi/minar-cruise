# 2026-08 — decouple Schedule from the slot enum

Removes `SCHEDULED_TIME` (BREAKFAST/LUNCH/SUNSET/DINNER/CUSTOM) and with it
`@@unique([day, schedulePackage])`, which allowed exactly one sailing per
(IST day, slot) — five a day, ever. A sailing becomes what it always was in the
data: a **time window**. Also moves seat reservation to *before* the Razorpay
order, so the webhook stops rebuilding bookings from payment notes.

Builds on `2026-08-tz` (instants) and supersedes `2026-08-schedule-overlap/001`
(see "The overlap constraint" below).

## Order

| Step | File | Reversible |
|---|---|---|
| 1 | `000_audit.sql` — read-only gates; sections 2, 4, 5, 7 must pass | n/a |
| 2 | `001_expand.sql` — additive columns, BOOKING_STATUS | yes, `001_expand_down.sql` |
| 3 | `002_resolve_known_overlaps.sql` — four hand-decided deletes (2 empty rows, plus both 2026-05-03 17:30 rows) | no (guarded) |
| 4 | `003_backfill_closures.sql` — slot markers → closure windows | dump only |
| 5 | `004_backfill_booking_status.sql` — classify existing bookings | dump only |
| 6 | `005_verify.sql` — the invariants; **all must be 0** | n/a |
| 7 | `006_contract.sql` — drops + constraints | **NO** |

`rehearse.sh` runs the whole thing against a restored production dump and
asserts the result. Run it before touching anything real:

```sh
cd minar-cruise && bash prisma/sql/2026-08-decouple-slots/rehearse.sh
```

## What the BLOCKED rows become — the one genuinely lossy decision

229 production rows are `(day, slot)` with NULL instants: "this slot is shut on
this day". Once slots are gone that sentence has no referent.

The obvious translation — "blocked SUNSET means the boat is idle 17:30–19:30" —
was measured against production and **collides with a live sailing on 82 of 229
rows (36%)**. Every collision is evening slots sharing the same water: a blocked
SUNSET next to a running *Sunset with Dinner cruise*.

That is not bad data. It proves the row never meant the boat was idle. It meant
*"do not let anyone open a sunset booking that day"* — per-slot booking
suppression against an implicit five-slot grid, and the grid is exactly what
this migration deletes.

So the rule is: **per day, union the closed windows, subtract the windows
occupied by live sailings, emit the remainder.** A sailing already on the water
makes a closure over it redundant, because the widened EXCLUDE constraint alone
stops anything overlapping it.

Result on the 2026-08-16 production copy: 229 rows / 112 days → **125 rows / 73
days**, 39 days entirely redundant, shortest 30 min, longest 6 h. All five
invariants come back 0 — no manual resolution list is needed.

Plain SQL, not TypeScript: this is range algebra (`range_agg` + multirange
difference, core since PG14) over instants that already exist. Nothing derives a
sailing from a package, so there is no parser to share and no user-defined
function is created. Category windows are read from live `Package` rows, so
editing a departure before this runs moves the closure with it.

## The overlap constraint

`2026-08-schedule-overlap/001` **has never been applied to production and could
not be**: an exclusion constraint validates on ADD, and production carried
overlapping historical pairs. It built cleanly on dev and `minar_test` only
because seeded data is clean. `006_contract.sql` replaces it with a constraint
that is **wider** and **global**.

**Wider** — the `scheduleStatus <> 'BLOCKED'` term is gone, so closures are
policed too. That is what makes a closure mean anything at the database level,
and it makes a whole-day closure work with no new mechanism: a 1440-minute
closure simply excludes everything that day. `MAX_SAILING_MINUTES` is already
exactly 1440, so `findOverlappingSchedule` needs no change.

**Global** — every row, every date. This file previously described a grandfather
cutoff at `TIMESTAMPTZ '2026-06-01 00:00:00+05:30'`; it is gone, and with it the
only date this migration baked into the schema. The two historical pairs that
forced it are resolved upstream instead, and they turned out to be different
kinds of problem:

| Pair | What it actually was | Resolution |
|---|---|---|
| 2026-05-03 | A **one-evening substitution**. The operator created *Sunset with Dinner cruise* at 07:28:02Z on 2026-04-15 and wrote a 134-adult `BLOCKED` booking onto *Sunset cruise* 39 seconds later, taking it to exactly 150 = `maxBoatSeat`. That hold is the slot model's only way to say "stop selling this" — the artifact closures replace. | Both 17:30 rows deleted in `002`, on the owner's decision (2026-08-27), cascading 11 bookings. `Payments` has no FK back, so the money records survive as orphans. |
| 2025-11-13 | **Not a data problem at all.** A 960-minute phantom sailing left behind because the tz backfill was never re-run after `2026-08-tz/002_resolve_known_typos.sql` corrected its `fromTime` — see trap 3 below. | Dissolves once the backfill re-runs. No decision needed. |

Dropping the cutoff also closed a hole it had: a partial-index predicate must
hold for **both** rows before they are compared, so a new post-cutoff row
overlapping an old pre-cutoff row was never caught by the database at all.

`tests/integration/schedule-admin.test.ts` has a `describe("no grandfather
cutoff")` block that overlaps two sailings in 2019. Every other fixture in that
file is dated 2026-08 and sits above the old cutoff, so none of them can tell a
global constraint from a grandfathered one; that block is the only thing that
fails if the exemption returns.

## Three ordering traps

The first two are the same shape: a schema catch-up drops the column the next
backfill needs. The third is a correction that lands after the step that
consumed the value.

1. `db push` against the current `schema.prisma` drops `fromTime`/`toTime`
   before `backfill-schedule-instants.ts` can parse them. The tz chain must run
   first, on the old shape.
2. It equally drops `schedulePackage` before `003_backfill_closures.sql` can read
   it. `rehearse.sh` therefore diffs against **`HEAD:prisma/schema.prisma`** —
   the state this migration starts from, which still has the slot column — never
   against the working tree.

3. `2026-08-tz/002_resolve_known_typos.sql` corrects `fromTime` **strings**, but
   the backfill has already derived instants from the bad ones, and
   `003_timestamptz` then drops the strings — so the correction never reaches
   `startsAt`/`endsAt`. That file's own header says to re-run the backfill
   afterwards; `rehearse.sh` did not, and the result was a permanent 960-minute
   phantom sailing (23:00 IST → 15:00 IST next day) on
   `cmggbnj850069o90kqaibjw7y` — precisely the 16-hour cruise the typo file
   exists to prevent. It passed every invariant: 960 < `MAX_SAILING_MINUTES`
   (1440), `endsAt > startsAt`, and `day` still agreed with `startsAt` in IST.
   `rehearse.sh` step **2b-bis** now re-runs it and asserts the row is 240
   minutes. **Production has not been migrated, so this is a live trap, not just
   a rehearsal artifact.**

Related: the unique index is dropped in `003`, not `006`, because it is what
physically blocks the closure insert (every closure carries the same vestigial
slot value, so a day needing two collides). Dropping a UNIQUE index can never
invalidate an existing row.

## Booking status

`description` is NOT NULL free text that has been doubling as a status field:
137 production rows read `CLOSED`/`BLOCKED`/`DUMMY` — plus the misspellings
`CLOESD`, `C;LOSED`, `DUMMYH` and a trailing-newline `CLOSED`. Because they are
misspelt four ways the classifier **cannot** be an allow-list; it is
"normalised description ≠ `ONLINEPAYMENT` → `ADMIN_HOLD`", which captures all
137 exactly. `004` prints every distinct value it classified for review.

These rows carry real counts (11,550 adults under `CLOSED` alone) and exist to
take the boat off the market, so `ADMIN_HOLD` consumes seats exactly like
`CONFIRMED`. Seats consumed = `CONFIRMED` + `ADMIN_HOLD` + unexpired `RESERVED`.

## Governance

Unchanged from the tz migration — after any schema change this must be empty:

```sh
prisma migrate diff --from-url "$DATABASE_URL" \
  --to-schema-datamodel prisma/schema.prisma --script
```

And `tests/setup-test-db.sh` applies `006_contract.sql` so the suite runs against
the real constraint shape; `db push` creates none of it.

**Expected residual drift on a rehearsed prod copy.** After `rehearse.sh` the
drift check still reports two items:

```
ALTER TYPE "PROCESSING_STATUS" ADD VALUE 'IGNORED';
DROP INDEX "Events_eventId_idx";  CREATE UNIQUE INDEX "Events_eventId_key" ...
```

Neither is from this migration — nothing in the output names `Booking`,
`Schedule` or `BOOKING_STATUS`. They belong to `2026-08-events-unique`, whose
schema change is in the working tree but not in `HEAD`, and step 3 of
`rehearse.sh` deliberately diffs against `HEAD:prisma/schema.prisma` (see the
ordering traps above). They disappear once that work is committed.

The check that matters is that **this** migration adds nothing to the list —
which is how the `Booking_paymentsId_fkey` gap was caught: making `paymentsId`
nullable flips Prisma's referential default from `RESTRICT` to `SET NULL`, so
the constraint has to be re-added to match (`001_expand.sql`).
