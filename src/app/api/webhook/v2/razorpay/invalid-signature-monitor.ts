/**
 * Making a webhook-secret rotation visible without building a mail amplifier.
 *
 * ## The problem
 *
 * A bad signature is answered with 200 on purpose — it will never become good,
 * so a non-2xx would only make Razorpay retry a delivery that cannot succeed.
 * The cost is that the single most likely production incident on this endpoint,
 * `RAZORPAY_WEBHOOK_SECRET` not matching the dashboard, presents as **"bookings
 * silently stopped being created"** and nothing else. Every delivery verifies
 * false, every delivery is acknowledged, and no status-based monitoring can see
 * it.
 *
 * ## Why not simply email on each one
 *
 * This endpoint is unauthenticated. Anyone can POST a bad signature as fast as
 * they like, so one email per failure hands an attacker an unbounded mail
 * amplifier pointed at the owner's inbox. The original code's comment made
 * exactly this argument and settled for a log line; that reasoning is right, and
 * this module keeps it.
 *
 * ## What this does instead
 *
 * Two signals with different reliability, deliberately:
 *
 *  1. **The log marker.** `[razorpay-webhook] INVALID_SIGNATURE` on every
 *     failure, now carrying a rolling count. This is the RELIABLE signal and the
 *     one platform alerting should key on.
 *  2. **An email**, at most one per hour per process, and only once a burst
 *     crosses `ALERT_THRESHOLD`. A rotation produces a steady stream and trips
 *     it; a lone probe does not.
 *
 * ## The honest caveat
 *
 * This counter is in-memory, so it is per-instance and resets on every cold
 * start. On a serverless deploy it will UNDER-count badly and may never reach
 * the threshold on any single instance. That is why the log marker, not the
 * email, is the load-bearing signal — the email is a backstop that a real
 * rotation (sustained volume, every instance affected) will trip somewhere.
 *
 * Making it durable would mean writing a row keyed on unverified input, since
 * there is no authenticated identifier available at this point in the request.
 * That is an attacker-writable table, which is a worse problem than the one it
 * solves.
 */
import { resolveAlertRecipients } from "@/lib/helpers/alertRecipients";
import { sendConfirmationEmail } from "@/lib/helpers/resend";
import { invalidSignatureEmailTemplate } from "./invalid-signature-email";

const WINDOW_MS = 15 * 60_000;
const ALERT_THRESHOLD = 5;
const ALERT_COOLDOWN_MS = 60 * 60_000;

let windowStartedAt = 0;
let countInWindow = 0;
let lastAlertAt = 0;

/** Test-only: the counters are module state and would otherwise leak between tests. */
export function __resetInvalidSignatureMonitor() {
  windowStartedAt = 0;
  countInWindow = 0;
  lastAlertAt = 0;
}

export const INVALID_SIGNATURE_MARKER = "[razorpay-webhook] INVALID_SIGNATURE";

/**
 * Record one signature-verification failure.
 *
 * Never throws and never awaits the mail send — a Resend outage must not change
 * how the webhook answers, and this runs on the request path.
 */
export function recordInvalidSignature(eventId: string | null) {
  const now = Date.now();

  if (now - windowStartedAt > WINDOW_MS) {
    windowStartedAt = now;
    countInWindow = 0;
  }
  countInWindow += 1;

  // Deliberately never logs the body or the signature: both are
  // attacker-controlled, and this line ends up in shared log storage.
  console.error(INVALID_SIGNATURE_MARKER, {
    eventId,
    countInWindow,
    windowMinutes: WINDOW_MS / 60_000,
  });

  if (countInWindow < ALERT_THRESHOLD) return;
  if (now - lastAlertAt < ALERT_COOLDOWN_MS) return;
  lastAlertAt = now;

  const recipientEmail = resolveAlertRecipients(["admin", "dev"]);
  if (recipientEmail.length === 0) return;

  void sendConfirmationEmail({
    emailSubject: "🚨[MINAR:ERROR]: Razorpay webhook signatures are failing.",
    recipientEmail,
    emailComponent: invalidSignatureEmailTemplate({
      countInWindow,
      windowMinutes: WINDOW_MS / 60_000,
    }),
  })?.catch?.(() => {
    // Already logged above; an alert that cannot send must not break the route.
  });
}
