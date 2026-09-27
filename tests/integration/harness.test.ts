/**
 * Guards on the test harness itself, not on the app.
 *
 * The database check is the one that matters: `src/db` builds its PrismaClient
 * with no explicit datasource, and importing `@prisma/client` runs dotenv over
 * the real `.env`. tests/setup/db-guard.ts already refuses to start against
 * anything but a `*_test` database; this pins the exact name, so a future change
 * to how DATABASE_URL is resolved fails here rather than quietly truncating
 * `myapp`.
 *
 * EXPECTED_TEST_DB parameterises that name for the timezone matrix, which runs
 * one database per zone (minar_america_st_johns_test, ...) so several vitest
 * processes can run at once without sharing one. That is STRONGER than the old
 * hard-coded literal, not weaker: every test file TRUNCATEs all 22 tables, so
 * two runners on one database produce non-deterministic garbage that reads
 * exactly like a real bug. This assertion turns a TEST_DATABASE_URL that failed
 * to take effect into an immediate, unambiguous failure on the first file.
 * db-guard.ts's `*_test` suffix rule still applies underneath it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { resetDb, type Baseline } from "../helpers/db";

let base: Baseline;

beforeEach(async () => {
  base = await resetDb();
});

const EXPECTED_DB = process.env.EXPECTED_TEST_DB ?? "minar_test";

describe("harness", () => {
  it(`is pointed at ${EXPECTED_DB}, never the dev database`, async () => {
    const rows = await db.$queryRaw<
      { current_database: string }[]
    >`SELECT current_database()`;
    expect(rows[0].current_database).toBe(EXPECTED_DB);
  });

  /**
   * A matrix cell that silently ran as UTC would report a clean pass for the
   * wrong reason, so pin that the injected zone actually took effect.
   *
   * Compares OFFSETS, not zone names. Zone ids are not canonical: ICU maps
   * `Asia/Kolkata` to its older CLDR alias `Asia/Calcutta`, so
   * `resolvedOptions().timeZone === process.env.TZ` is false for that zone even
   * though everything is working perfectly — an assertion that can never pass
   * is worse than none, because it trains you to ignore a red cell.
   *
   * The offset is also the thing that actually matters, and checking it proves
   * more than Intl alone can: ICU resolves a zone name even when libc has no
   * zoneinfo, and it is libc that `Date`'s local methods read.
   */
  it("honours the TZ the runner injected", () => {
    const want = process.env.TZ;
    if (!want) return; // plain `make test-integration`, no zone forced

    const instant = new Date("2026-09-23T00:00:00Z");
    const offsetOf = (timeZone?: string) =>
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        timeZoneName: "longOffset",
      })
        .formatToParts(instant)
        .find((part) => part.type === "timeZoneName")?.value;

    // The process's own zone must behave exactly like the one that was asked for.
    expect(offsetOf(undefined)).toBe(offsetOf(want));

    // And when the requested zone is NOT at zero offset, libc must agree — this
    // is the half that catches a missing tzdata, where Date silently falls back
    // to UTC without erroring.
    //
    // Compared against offsetOf("UTC") rather than a literal: `longOffset`
    // renders UTC as "GMT+00:00", not "GMT", so a hard-coded string made this
    // branch run for the UTC cells themselves and assert that a genuinely-UTC
    // process was not UTC.
    if (offsetOf(want) !== offsetOf("UTC")) {
      expect(instant.toString()).not.toContain("GMT+0000");
    }
  });

  it("has the CHECK constraints that db push alone would not create", async () => {
    const rows = await db.$queryRaw<{ conname: string }[]>`
      SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      WHERE con.contype = 'c'
        AND c.relname IN ('Package', 'Schedule', 'BookingLink')
    `;
    const names = rows.map((r) => r.conname);

    // The invariant the whole UTC-instants migration exists to enforce.
    expect(names).toContain("Schedule_day_matches_startsAt");
    expect(names).toContain("Schedule_instants_ordered");
    expect(names).toContain("Schedule_instants_present");
    expect(names).toContain("Package_startMinutesIst_range");
    expect(names).toContain("Package_duration_range");
    expect(names).toContain("BookingLink_schedule_ordered");
  });

  it("truncates and re-seeds between tests", async () => {
    expect(await db.package.count()).toBe(1);
    expect(await db.booking.count()).toBe(0);
    expect(base.pkg.startMinutesIst).toBe(540);
    // gstRate is a PERCENTAGE — 5, not 0.05.
    expect(base.taxConfig.gstRate).toBe(5);
  });
});
