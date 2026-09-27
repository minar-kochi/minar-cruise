/**
 * Which database and which timezone is THIS process actually in?
 *
 * Exists because the compose `environment:` override for DATABASE_URL on
 * minar-dev-tz is something to assert, not assume. dotenv (which `@prisma/client`
 * runs over the real .env on import) does not overwrite an already-set key, and
 * @next/env is documented not to override the shell — but tests/setup/db-guard.ts
 * records that exact resolution order biting once, with a `prisma db push` aimed
 * by an inline DATABASE_URL silently running against the .env database instead.
 *
 *   docker exec --user node -w /workspace/minar-cruise minar-dev-tz \
 *     node_modules/.bin/tsx tests/wire/probe.ts
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const [row] = await db.$queryRaw<
    { db: string; tz: string; now: Date }[]
  >`SELECT current_database() AS db, current_setting('TimeZone') AS tz, now() AS now`;

  console.log(
    JSON.stringify(
      {
        // The process side.
        processTZ: process.env.TZ ?? "<unset>",
        intlTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        // Proves libc zoneinfo, not just ICU: Date's local methods read libc,
        // and an unresolvable zone falls back to UTC without erroring.
        localRendering: new Date("2026-09-23T00:00:00Z").toString(),
        // The database side — asked of the SERVER, never inferred from the URL.
        database: row.db,
        serverTimeZone: row.tz,
        serverNow: row.now.toISOString(),
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(`\n${e instanceof Error ? e.message : e}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
