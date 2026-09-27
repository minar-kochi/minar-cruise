/**
 * TruncateTable — drop every object in the database, then push the schema back.
 *
 * `dbReset.sql` is not a TRUNCATE despite the name: it drops triggers,
 * constraints, indexes, views, TABLES, sequences, extensions, functions and
 * non-public schemas. There is no undo and no confirmation dialog afterwards, so
 * everything here is about being sure of the target BEFORE the first child
 * process starts.
 *
 *
 * ## What was wrong with the previous guard
 *
 * Three separate failures, and the third is the one that mattered:
 *
 *   1. `process.env.DATABASE_URL_POOLED!` — the non-null assertion is a lie the
 *      type checker accepts. With the variable unset, `DATABASE_URL.includes(...)`
 *      threw `TypeError: Cannot read properties of undefined`, which `ClearDb`
 *      in ./utils catches and turns into `return false`. seed.ts then printed
 *      "You need to reset/migrate database before you seed" and carried on. A
 *      guard that fails by throwing inside a try/catch is not a guard.
 *
 *   2. It guarded `DATABASE_URL_POOLED`. The two commands below are aimed by
 *      `DATABASE_URL` / `DIRECT_URL` — schema.prisma declares
 *      `url = env("DATABASE_URL")`, `directUrl = env("DIRECT_URL")`, and
 *      DATABASE_URL_POOLED appears in neither. So the thing that was checked was
 *      not the thing that got dropped. Point the pooled URL at localhost and the
 *      direct one at production and the old check waved it through in silence.
 *
 *   3. A non-localhost URL only PROMPTED, and the prompt is a plain
 *      `Y`-plus-four-digits. That is a speed bump in front of "drop production",
 *      and it is reachable by anyone who runs `pnpm seed-ts` with a stale shell.
 *
 *
 * ## What replaces it
 *
 * The repo already has a settled answer to "which database am I really on", and
 * it is not "read an environment variable": `prisma/sql/migrate.sh` and
 * `scripts/prod-audit.sh` both run `SELECT current_database()` and refuse to
 * guess, and `tests/setup/db-guard.ts` does the same before the integration
 * suite truncates anything. The reason those exist is that Prisma's URL
 * resolution has surprised this codebase before — migrate.sh and rehearse.sh
 * both carry warnings about `.env` and an inline `DATABASE_URL` fighting over a
 * command. (Measured on prisma 6.10.1, 2026-09-23, the inline value does win:
 * `DATABASE_URL=…/hyg4 npx prisma migrate status` prints "Environment variables
 * loaded from .env" and then "database \"hyg4\"". But this file has no business
 * depending on which way that goes, in this version or the next.) An environment
 * variable describes an intention; `current_database()` is the fact.
 *
 * So: parse the URLs to know what we intend, then open the connection Prisma
 * itself will resolve — `new PrismaClient()` with no explicit datasource, which
 * reads DATABASE_URL through the same `.env`-aware path the CLI uses — and make
 * the server state its own name and address. Every disagreement aborts.
 *
 * Nothing here prompts its way past a failed check. The prompt survives only for
 * the case that passed every check, because `myapp` is the dev database and
 * losing a morning's seed data to a reflex is still worth one deliberate pause.
 */
import util from "node:util";
import { PrismaClient } from "@prisma/client";
import { ConfirmDelete } from "./ConfirmDelete";
const execs = util.promisify(require("node:child_process").exec);

/** Hosts we are willing to drop a database on. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Names that are never a legitimate target, whatever the URL says.
 * `myapp` is deliberately absent: it IS the dev database this is meant to reset.
 * `*_test` belongs to the vitest harness, which builds it with `make test-db-setup`
 * and would not survive having its extensions and constraints dropped underneath it.
 */
const FORBIDDEN = new Set(["postgres", "template0", "template1"]);

/**
 * Abort. Prints the reason and exits non-zero; does NOT throw.
 *
 * Throwing would be wrong here even though it reads better. `ClearDb` in
 * ./utils.ts — the only caller — wraps this in try/catch and turns any throw
 * into `return false`, whereupon prisma/seed.ts logs "You need to reset/migrate
 * database before you seed" and SEEDS ANYWAY. That is how the old TypeError
 * disappeared. A refusal has to be unswallowable to be a refusal, and
 * `process.exit` is already this directory's idiom for it (see ConfirmDelete,
 * and the localhost gate at the top of seed.ts).
 */
function refuse(message: string): never {
  console.error(`REFUSING to reset the database: ${message}`);
  process.exit(1);
}

/** Parse one connection URL, or abort. Never returns a partially-known target. */
function parseDbUrl(varName: string, raw: string | undefined) {
  if (!raw || raw.trim() === "") {
    refuse(
      `${varName} is not set. This resets whatever Prisma happens to be ` +
        `pointed at, so an absent target is an abort, not a default.`,
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    refuse(`${varName} is not a parseable URL.`);
  }
  // `new URL("postgres://h/db").pathname` is "/db"; a URL with no path at all
  // leaves it "" or "/", which names no database and must not be guessed at.
  const database = url.pathname.replace(/^\//, "");
  if (!database) {
    refuse(`${varName} names no database (empty path).`);
  }
  return { database, host: url.hostname, port: url.port || "5432", url };
}

export async function TruncateTable() {
  // ---------------------------------------------------------------- intent
  //
  // DATABASE_URL aims `prisma db execute`. `prisma db push` prefers `directUrl`
  // when the datasource declares one, and schema.prisma does — so BOTH are
  // checked, and they have to agree. Two different targets between the drop and
  // the re-push is not a configuration this should try to interpret.
  //
  // DATABASE_URL_POOLED is deliberately not consulted. Neither command uses it;
  // reading it here is what made the old check decorative.
  const target = parseDbUrl("DATABASE_URL", process.env.DATABASE_URL);
  const direct = parseDbUrl("DIRECT_URL", process.env.DIRECT_URL);
  if (direct.database !== target.database || direct.host !== target.host) {
    refuse(
      `DATABASE_URL points at ${target.host}/${target.database} but DIRECT_URL ` +
        `points at ${direct.host}/${direct.database}. ` +
        `db execute would use one and db push the other.`,
    );
  }

  if (!LOOPBACK.has(target.host)) {
    refuse(
      `${target.host} is not a local host. This drops every table, index and ` +
        `extension in "${target.database}"; there is no confirmation prompt ` +
        `that makes that an acceptable thing to do to a remote database. ` +
        `If you really mean it, take a dump first and run the SQL by hand.`,
    );
  }
  if (FORBIDDEN.has(target.database) || target.database.endsWith("_test")) {
    refuse(`"${target.database}" is not a database this may reset.`);
  }

  // ------------------------------------------------------------- the fact
  //
  // No explicit datasource: this client resolves DATABASE_URL exactly the way
  // the Prisma CLI about to run below will, `.env` and all. Anything it reports
  // is what the destructive commands will actually be holding.
  const db = new PrismaClient();
  let rows: { db: string; host: string | null }[];
  try {
    // `host(...)`, not `inet_server_addr()::text`: the inet cast keeps the
    // netmask, so a perfectly local server answers "::1/128" and a naive
    // string compare against "::1" refuses it. `host()` strips the mask.
    rows = await db.$queryRaw<{ db: string; host: string | null }[]>`
      SELECT current_database() AS db, host(inet_server_addr()) AS host
    `;
  } catch (e) {
    // Unreachable is a refusal, not a retry: the whole point is that nothing
    // destructive runs until the server has named itself.
    await db.$disconnect().catch(() => {});
    refuse(
      `cannot reach ${target.host}:${target.port}/${target.database} to confirm ` +
        `the target. ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  await db.$disconnect();
  const actual = rows[0];
  if (!actual?.db) refuse("the server did not report a database name.");

  if (actual.db !== target.database) {
    refuse(
      `DATABASE_URL names "${target.database}" but the server says it is ` +
        `"${actual.db}". Refusing to guess which one you meant.`,
    );
  }
  // Re-run the name rules against what the SERVER said, not only against the
  // URL — the point of asking is that the two can disagree.
  if (FORBIDDEN.has(actual.db) || actual.db.endsWith("_test")) {
    refuse(`"${actual.db}" is not a database this may reset.`);
  }
  // NULL means a unix socket, i.e. same machine. Over TCP a genuinely local
  // server answers with a loopback address; a remote one answers with its own.
  if (actual.host !== null && !LOOPBACK.has(actual.host)) {
    refuse(
      `the URL says ${target.host} but the server reports its address as ` +
        `${actual.host}. That is not a local database.`,
    );
  }

  // ------------------------------------------------------------- the pause
  console.log(
    `Target confirmed by the server: ${actual.db} @ ${actual.host ?? "local socket"}`,
  );
  const confirmed = await ConfirmDelete({
    message:
      `About to DROP every table, index, extension and function in ` +
      `"${actual.db}". This cannot be undone.`,
  });
  if (!confirmed) {
    process.exit();
  }

  console.log("RESETTING DATABASE");
  // `--url` pins this to the connection just verified instead of letting the CLI
  // re-resolve it from .env. `db push` has no equivalent flag, which is exactly
  // why the check above had to be made against Prisma's own resolution rather
  // than against the string in process.env.
  const { stdout: deleteDb, stderr } = await execs(
    `npx prisma db execute --url "${target.url.toString()}" --file './prisma/functions/dbReset.sql'`,
  );
  console.log(deleteDb, "\n");
  // stderr is NOT treated as failure: `execs` already rejects on a non-zero
  // exit, and the Prisma CLI writes ordinary notices ("Environment variables
  // loaded from .env", update nags) to stderr. The previous code threw on those,
  // so a successful reset could still be reported as a crash.
  if (stderr) console.warn(stderr);

  const { stdout: generate, stderr: generateErr } =
    await execs(`npx prisma db push`);
  console.log(generate, "\n\n", generateErr);
  return true;
}
