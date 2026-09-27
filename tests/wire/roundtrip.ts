/**
 * The booking money-path, driven over REAL HTTP against a running server.
 *
 * Seeds a clean database, holds seats the way the reserve procedure does,
 * then delivers a genuinely-signed `order.paid` to the server's own socket and
 * asserts what landed. See tests/wire/deliver.ts's header for what this proves
 * that the in-process vitest suite structurally cannot.
 *
 * Deliberately does NOT call `$RazorPay.orders.create`. The reserve procedure
 * hits Razorpay's live test API, which makes this depend on an outbound network
 * and on someone else's uptime for no extra coverage of OUR code: the order id
 * is an opaque string either way, and every assertion below is about what the
 * WEBHOOK does with it. The booking is therefore written exactly as
 * reserveBookingAndCreateOrder writes it — RESERVED, with `razorpayOrderId` and
 * `quotedTotalPaise` — and the webhook then has to reach the same verdict.
 *
 * Run INSIDE the container, pointed at the TZ-shifted server:
 *
 *   docker exec --user node -w /workspace/minar-cruise minar-dev-tz \
 *     node_modules/.bin/tsx tests/wire/roundtrip.ts --base http://localhost:3026
 *
 * WARNING: it TRUNCATES its database. db-guard's `*_test` rule does not apply to
 * a plain tsx script, so it refuses anything not ending in `_test` itself.
 */
import crypto from "node:crypto";
import { db } from "@/db";
import { resetDb } from "../helpers/db";
import { makeSchedule, key } from "../helpers/factories";
import { orderPaidEvent, newEventId } from "../fixtures/razorpay";
import { getNotes } from "@/lib/razorpay/getNotes";
import {
  addDaysToKey,
  dayKeyOfDateColumn,
  istDayKeyOf,
  istToday,
} from "@/lib/datetime";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? "PASS" : "FAIL"}  ${label}` +
      (ok ? "" : `\n          expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`),
  );
}

async function deliver(base: string, body: unknown, eventId: string) {
  // Serialised ONCE: this exact string is both signed and sent.
  const raw = JSON.stringify(body);
  const signature = crypto
    .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!)
    .update(raw, "utf8")
    .digest("hex");
  const res = await fetch(`${base}/api/webhook/v2/razorpay`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Razorpay-Signature": signature,
      "x-razorpay-event-id": eventId,
    },
    body: raw,
  });
  return { status: res.status, text: await res.text() };
}

async function main() {
  const base = arg("base") ?? "http://localhost:3026";

  const [{ current_database: dbName }] = await db.$queryRaw<
    { current_database: string }[]
  >`SELECT current_database()`;
  if (!dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to truncate "${dbName}": this script only runs against a *_test database.`,
    );
  }

  console.log(`server   ${base}`);
  console.log(`database ${dbName}`);
  console.log(`processTZ ${process.env.TZ ?? "<unset>"}  (the server's TZ may differ — that is the point)`);
  console.log("");

  const { pkg, bookingConfig } = await resetDb();

  // Far enough out that the package's minLeadTimeHours cannot refuse it, and
  // expressed as an IST DAY KEY rather than an instant, because that is what the
  // schedule's `day` column means.
  const dayKey = addDaysToKey(istToday(), 3);
  const schedule = await makeSchedule({
    day: dayKey,
    packageId: pkg.id,
    packageStartMinutesIst: pkg.startMinutesIst,
    packageDurationMinutes: pkg.duration,
  });

  console.log("--- the schedule the booking hangs off ---");
  check(
    "day column round-trips to the IST day key we asked for",
    dayKeyOfDateColumn(schedule.day),
    dayKey,
  );
  // THE invariant the whole UTC-instants migration exists to enforce, checked
  // here in application code from a process whose TZ is neither UTC nor IST.
  check(
    "startsAt lands on that same IST day (Schedule_day_matches_startsAt)",
    istDayKeyOf(schedule.startsAt!),
    dayKeyOfDateColumn(schedule.day),
  );

  const user = await db.user.create({
    data: { name: "Wire Test", email: "wire@test.invalid", contact: "9876500000" },
  });

  // Mirrors reserveBookingAndCreateOrder: the row is written FIRST and holds
  // every detail; notes only says which row.
  const quotedTotalPaise = pkg.adultPrice * 2;
  const orderId = `order_WIRE${Date.now()}`;
  const booking = await db.booking.create({
    data: {
      numOfAdults: 2,
      numOfChildren: 0,
      numOfBaby: 0,
      status: "RESERVED",
      holdExpiresAt: new Date(Date.now() + 10 * 60_000),
      razorpayOrderId: orderId,
      quotedTotalPaise,
      description: "Online Payment",
      // Relation form: Prisma refuses a create that mixes scalar foreign keys
      // with nested writes, and a RESERVED hold has no Payments row yet.
      schedule: { connect: { id: schedule.id } },
      user: { connect: { id: user.id } },
    },
  });

  console.log("\n--- first delivery ---");
  const event = orderPaidEvent({
    notes: getNotes({ bookingId: booking.id }),
    amountPaid: quotedTotalPaise,
    orderId,
  });
  const eventId = newEventId("wire");
  const first = await deliver(base, event, eventId);
  check("HTTP status", first.status, 200);

  const confirmed = await db.booking.findUniqueOrThrow({
    where: { id: booking.id },
    include: { payment: true },
  });
  check("booking status", confirmed.status, "CONFIRMED");
  check("hold released", confirmed.holdExpiresAt, null);
  check("one Payments row", (await db.payments.count()), 1);
  check(
    "payment amount is the quoted total, in RUPEES as that column stores them",
    confirmed.payment?.totalAmount,
    Math.trunc(quotedTotalPaise / 100),
  );

  const ev = await db.events.findUniqueOrThrow({ where: { eventId } });
  check("event terminal state", ev.status, "SUCCESS");
  check("event linked to the booking", ev.bookingId, booking.id);

  console.log("\n--- redelivery of the SAME event id (idempotency) ---");
  const second = await deliver(base, event, eventId);
  check("HTTP status", second.status, 200);
  check("still exactly one Payments row", await db.payments.count(), 1);
  check("still exactly one Events row", await db.events.count(), 1);

  console.log("\n--- two deliveries of a NEW event, genuinely concurrent ---");
  // Only possible over the wire: the integration project is fileParallelism:false
  // / maxWorkers:1, so two requests racing `SELECT ... FOR UPDATE` on separate
  // connections cannot happen there.
  const user2 = await db.user.create({
    data: { name: "Wire Race", email: "race@test.invalid", contact: "9876500001" },
  });
  const orderId2 = `order_WIRE${Date.now()}b`;
  const booking2 = await db.booking.create({
    data: {
      numOfAdults: 1,
      numOfChildren: 0,
      numOfBaby: 0,
      status: "RESERVED",
      holdExpiresAt: new Date(Date.now() + 10 * 60_000),
      razorpayOrderId: orderId2,
      quotedTotalPaise: pkg.adultPrice,
      description: "Online Payment",
      schedule: { connect: { id: schedule.id } },
      user: { connect: { id: user2.id } },
    },
  });
  const event2 = orderPaidEvent({
    notes: getNotes({ bookingId: booking2.id }),
    amountPaid: pkg.adultPrice,
    orderId: orderId2,
  });
  const raceId = newEventId("wire-race");
  const [r1, r2] = await Promise.all([
    deliver(base, event2, raceId),
    deliver(base, event2, raceId),
  ]);
  console.log(`  responses: ${r1.status} / ${r2.status}`);
  check(
    "both answered without a 5xx",
    [r1.status, r2.status].every((s) => s < 500),
    true,
  );
  check("second booking confirmed exactly once", await db.payments.count(), 2);
  check(
    "one Events row for the racing key",
    await db.events.count({ where: { eventId: raceId } }),
    1,
  );

  console.log("\n--- seats ---");
  const seatRows = await db.booking.findMany({
    where: { scheduleId: schedule.id, status: "CONFIRMED" },
    select: { numOfAdults: true, numOfChildren: true, numOfBaby: true },
  });
  const seats = seatRows.reduce(
    (n, b) => n + b.numOfAdults + b.numOfChildren + b.numOfBaby,
    0,
  );
  check("three seats consumed on one schedule", seats, 3);
  check("within the boat cap", 3 <= bookingConfig.maxBoatSeat, true);

  console.log(
    `\n${failures === 0 ? "ALL PASS" : `${failures} FAILURE(S)`} — over-the-wire round trip against ${base}`,
  );
  if (failures > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(`\n${e instanceof Error ? e.stack : e}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
