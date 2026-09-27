/**
 * Deliver a genuinely-signed Razorpay webhook to a RUNNING server, over HTTP.
 *
 * The vitest suite calls the exported `POST` in-process. That is the right
 * default — it is fast and deterministic — but it cannot exercise anything
 * between the socket and the handler. This can:
 *
 *   - the raw body as it survives a real HTTP round trip. route.ts:72 does
 *     `await request.text()` and verifies THAT string; in-process the body never
 *     crosses a socket, so chunking, Content-Length and charset are untested.
 *   - `headers()` resolving from a genuine request scope rather than the
 *     AsyncLocalStorage shim in tests/setup/next-headers.ts.
 *   - `server-only` and `next/cache` in their real form. vitest aliases both
 *     (vitest.config.mts), so the in-process path never loads the real modules.
 *   - true concurrency. The integration project is `fileParallelism: false,
 *     maxWorkers: 1`, so two deliveries racing `SELECT ... FOR UPDATE` across
 *     separate connections is impossible there and trivial here.
 *
 * What it still cannot prove is the one thing only Razorpay can: that OUR
 * serialisation matches THEIRS. We sign the bytes we send, so a divergence in
 * their `\uXXXX` escaping or key ordering is invisible either way. See
 * tests/helpers/webhook.ts's header — this closes part of that circularity, not
 * all of it.
 *
 * Run it INSIDE the container (the image deliberately ships no curl, and Node 22
 * has global fetch, which also keeps the secret out of shell history):
 *
 *   docker exec --user node -w /workspace/minar-cruise minar-dev-tz \
 *     node_modules/.bin/tsx tests/wire/deliver.ts --base http://localhost:3026
 *
 * Flags:
 *   --base <url>      server to POST to (default http://localhost:3026)
 *   --booking <id>    booking id to put in notes (required unless --raw)
 *   --amount <paise>  order amount_paid (default: the booking's quotedTotalPaise)
 *   --order <id>      razorpay order id (default: the booking's razorpayOrderId)
 *   --event-id <id>   x-razorpay-event-id; repeat a value to test idempotency
 *   --raw <file>      send this file's bytes verbatim instead of building an event
 *   --bad-signature   sign with the wrong secret, to check the rejection path
 *   --times <n>       deliver n times CONCURRENTLY (races the row lock)
 */
import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { orderPaidEvent } from "../fixtures/razorpay";
import { getNotes } from "@/lib/razorpay/getNotes";

const db = new PrismaClient();

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const base = arg("base") ?? "http://localhost:3026";
  const times = Number(arg("times") ?? 1);
  const rawFile = arg("raw");

  let rawBody: string;
  let label: string;

  if (rawFile) {
    // Caller-chosen bytes. `JSON.stringify(JSON.parse(raw))` is not `raw` in
    // general, and surviving that difference is exactly what the signature
    // check has to do.
    rawBody = readFileSync(rawFile, "utf8");
    label = `raw file ${rawFile}`;
  } else {
    const bookingId = arg("booking");
    if (!bookingId) throw new Error("--booking <id> is required (or use --raw)");

    const booking = await db.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, razorpayOrderId: true, quotedTotalPaise: true },
    });
    if (!booking) throw new Error(`no Booking ${bookingId} in this database`);

    const amount = Number(arg("amount") ?? booking.quotedTotalPaise ?? 100_000);
    const orderId = arg("order") ?? booking.razorpayOrderId ?? undefined;

    // Notes come from the production builder, never hand-written: notes is the
    // whole contract between order creation and the webhook.
    const event = orderPaidEvent({
      notes: getNotes({ bookingId: booking.id }),
      amountPaid: amount,
      orderId,
    });

    // Serialised ONCE. This exact string is both signed and sent — the same
    // discipline as tests/helpers/webhook.ts:69-70. Signing an object and
    // sending a re-serialisation of it would test nothing.
    rawBody = JSON.stringify(event);
    label = `order.paid booking=${booking.id} order=${orderId} amount=${amount}`;
  }

  const secret = flag("bad-signature")
    ? "definitely-not-the-webhook-secret"
    : process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new Error("RAZORPAY_WEBHOOK_SECRET is not set in this process");

  const signature = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");

  // NOT newEventId(): that counter lives in module scope and resets with the
  // process, so two separate `deliver.ts` invocations both mint
  // "wire_TEST0000000002" and the second is silently treated as a REDELIVERY of
  // the first. Inside one vitest file that counter is exactly right; across
  // separate CLI runs it is a trap. Pass --event-id to opt back into a collision
  // deliberately.
  const eventId = arg("event-id") ?? `wire_${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;

  console.log(`POST ${base}/api/webhook/v2/razorpay`);
  console.log(`  ${label}`);
  console.log(`  x-razorpay-event-id: ${eventId}${flag("bad-signature") ? "  (DELIBERATELY BAD SIGNATURE)" : ""}`);
  console.log(`  bytes: ${Buffer.byteLength(rawBody, "utf8")}${times > 1 ? `  x${times} CONCURRENT` : ""}`);

  const send = () =>
    fetch(`${base}/api/webhook/v2/razorpay`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // route.ts:58 reads this via headers(), not from the request object.
        "X-Razorpay-Signature": signature,
        // route.ts:60 — the idempotency key. Events.eventId is UNIQUE.
        "x-razorpay-event-id": eventId,
      },
      body: rawBody,
    });

  const responses = await Promise.all(
    Array.from({ length: times }, () => send()),
  );

  // Indexed loop rather than .entries(): this tsconfig targets below ES2015
  // for iterables, so destructuring an ArrayIterator needs downlevelIteration.
  for (let i = 0; i < responses.length; i += 1) {
    const res = responses[i];
    const text = await res.text();
    console.log(`  <- [${i}] HTTP ${res.status}  ${text.slice(0, 200)}`);
  }
}

main()
  .catch((e) => {
    console.error(`\n${e instanceof Error ? e.message : e}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
