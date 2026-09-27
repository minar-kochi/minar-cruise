import {
  getEventById,
  updateEventToFailed,
  updateEventToIgnored,
} from "@/db/data/dto/events";
import { verifyWebhookSignature } from "@/lib/helpers/signature";
import { Events } from "@prisma/client";
import { headers } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { processEvent } from "./existing-event";
import { RazorpayWebhookEvent } from "./razer-pay.types";
import { handleOrderPaid } from "./handle-order";
import { OrderPaidEventError } from "@/class/razorpay/OrderPaidError";
import { handleErrorEmail } from "./handle-error-email";
import { MAX_EVENT_RETRY_WEBHOOK_COUNT } from "@/constants/config";
import { sendUnprocessableEventEmail } from "./send-unprocessable-event-email";
import { sendConfirmationEmail } from "@/lib/helpers/resend";
import { resolveAlertRecipients } from "@/lib/helpers/alertRecipients";
import { recordInvalidSignature } from "./invalid-signature-monitor";
import { unhandledFailureEmailTemplate } from "./unhandled-failure-email";

const { RAZORPAY_WEBHOOK_SECRET } = process.env;
if (!RAZORPAY_WEBHOOK_SECRET) {
  throw new Error("Please Define RAZORPAY_WEBHOOK_SECRET");
}

const json = (success: boolean, status: number) =>
  NextResponse.json({ success }, { status });

/**
 * ## Why this handler is split rather than one big try
 *
 * Every branch below ends with the `Events` row in a state that says what
 * happened. That used to be a matter of discipline and it did not hold: the
 * catch narrowed on `OrderPaidEventError`, so any other throw — a `TypeError`
 * from a malformed payload, a Prisma error escaping a handler's own try —
 * returned 500 with the row **untouched**. It stayed PROCESSING at
 * `FailedCount: 0`, which never reaches the FAILED branch of `processEvent`, so
 * the count never rose, so it never became fatal, so the escalation never fired.
 * Razorpay retried into the void and gave up. Customer charged, no booking, no
 * alert.
 *
 * The split makes it structural instead. The dividing line is **"is there an
 * Events row in hand?"**:
 *
 *   - Before `processEvent` returns there is nothing to mark, so that catch can
 *     only log. Nothing here has taken money.
 *   - After it, `event` is always in scope, so `dispatch` can be total.
 *
 * Anything added later lands on one side of that line or the other, and both
 * sides are already handled.
 */
export async function POST(request: NextRequest, res: NextResponse) {
  let eventId: string | null = null;

  try {
    const header = headers();
    const IncommingSignature = header.get("X-Razorpay-Signature");
    // The idempotency key.
    eventId = header.get("x-razorpay-event-id");

    if (!IncommingSignature || !eventId) {
      return json(false, 200);
    }

    /**
     * Read the body as TEXT and verify that exact string. Parsing first and
     * signing the re-serialised object is what the old code did, and it agrees
     * with Razorpay only when the payload happens to survive a round trip — see
     * the note on `generateSignature`.
     */
    const rawBody = await request.text();

    if (!verifyWebhookSignature(rawBody, IncommingSignature)) {
      /**
       * Deliberately 200: a bad signature will never become good, so a non-2xx
       * would only make Razorpay retry a delivery that can never succeed.
       *
       * The cost is that a forged or misconfigured delivery is invisible to any
       * status-based monitoring — and the likely cause, RAZORPAY_WEBHOOK_SECRET
       * not matching the dashboard, presents as "bookings silently stopped".
       * `recordInvalidSignature` is what makes that visible: a marker on every
       * failure, and a rate-limited email once a burst looks like a rotation
       * rather than a stray probe. It never mails per-request, because this
       * endpoint is unauthenticated and that would be a mail amplifier.
       */
      recordInvalidSignature(eventId);
      return json(false, 200);
    }

    // Parsed only AFTER verification, so an unverified body is never interpreted.
    let body: RazorpayWebhookEvent;
    try {
      body = JSON.parse(rawBody) as RazorpayWebhookEvent;
    } catch {
      return json(false, 400);
    }

    const { action, event } = await processEvent({
      eventId,
      event: await getEventById(eventId),
      payload: body?.payload ?? null,
      metadata: null,
    });

    switch (action) {
      case "SUCCESS":
      case "IGNORED":
        // Both terminal: the event has already been decided, nothing to redo.
        return json(true, 200);

      case "EVENT_CREATION_FAILED":
        // 422 makes Razorpay retry, which is right: the row could not be written
        // so nothing has been recorded and a later delivery may well succeed.
        console.error("[razorpay-webhook] EVENT_CREATION_FAILED", { eventId });
        return json(false, 422);

      case "PROCESSING":
        // Back-pressure: another delivery of this event is in flight.
        return json(true, 202);

      case "UNPROCESSABLE_CONTENT":
        return await escalate({ event, body });

      case "NEW_EVENT":
      case "RETRY":
        return await dispatch({ event, body });
    }
  } catch (error) {
    /**
     * Reachable ONLY before an Events row exists — reading headers, the body,
     * `JSON.parse`, `getEventById`, `processEvent` itself. There is nothing to
     * mark, so a loud log and a 500 (which makes Razorpay retry) is the only
     * honest answer. Everything past `processEvent` goes through `dispatch`,
     * which always has the row.
     */
    console.error("[razorpay-webhook] PRE_DISPATCH_FAILURE", { eventId, error });
    return json(false, 500);
  }
}

/**
 * Run the handler for an event we have decided to process.
 *
 * The try here is total on purpose — see the header comment. `failEvent` is the
 * single place a dispatch failure becomes an outcome.
 */
async function dispatch({
  event,
  body,
}: {
  event: Events;
  body: RazorpayWebhookEvent;
}) {
  try {
    if (body.event !== "order.paid") {
      /**
       * The row is created before `body.event` is looked at, so a subscribed
       * event type this route does not dispatch used to be recorded and then
       * left at PROCESSING for good — indistinguishable from a genuinely stuck
       * `order.paid`, and never cleaned up (`cleanupOldSuccessfulEvents` only
       * removes SUCCESS).
       *
       * IGNORED is terminal and says "authentic, recorded, deliberately not
       * acted on", which keeps the audit trail without faking work.
       */
      await updateEventToIgnored({
        id: event.id,
        description: `Not dispatched: event type "${body.event}"`,
      });
      return json(true, 200);
    }

    await handleOrderPaid({ payload: body.payload, event });
    return json(true, 200);
  } catch (error) {
    return await failEvent({ event, error });
  }
}

/**
 * Turn a dispatch failure into an answer, in a fixed order:
 *
 *  1. Alert. Wrapped, because a mail outage must never decide whether the row
 *     moves — the old code awaited `handleErrorEmail` unguarded *before*
 *     `updateEventToFailed`, so a throw there would have skipped the mark.
 *  2. Move the row. This is the part that must happen. If even this fails the
 *     database is unreachable, so answer 500 and let `processEvent`'s
 *     four-minute stuck-detector pick the row up on a later delivery.
 *  3. Answer: fatal -> 200 (Razorpay stops, a human owns it now);
 *     non-fatal -> 500 (Razorpay retries and the ladder climbs).
 */
async function failEvent({ event, error }: { event: Events; error: unknown }) {
  const known = error instanceof OrderPaidEventError ? error : null;
  const fatal = known?.fatal ?? false;

  /**
   * An unwrapped error carries no curated message, and `updateEventToFailed`
   * with an empty description leaves a row nobody can diagnose without finding
   * the matching log line. Build one from the error itself instead.
   */
  const description = known?.message?.trim()
    ? known.message
    : `Unhandled ${error instanceof Error ? error.name : typeof error}: ${
        error instanceof Error ? error.message : String(error)
      }`.slice(0, 500);

  console.error("[razorpay-webhook] DISPATCH_FAILED", {
    eventId: event.eventId,
    code: known?.code ?? "UNHANDLED",
    fatal,
    description,
  });

  try {
    if (known?.emailPayload) {
      /**
       * Gated on the payload alone, not on the `email` flag it used to also
       * require. `handle-order.ts`'s UNKNOWN_NOTES_EVENT built a payload but
       * never set `email: true`, and the flag defaults to false — so that alert,
       * for contaminated notes on an order that has already been paid, had never
       * sent once.
       */
      await handleErrorEmail({ emailPayload: known.emailPayload });
    } else {
      await sendUnhandledFailureAlert({ event, description });
    }
  } catch (alertError) {
    console.error("[razorpay-webhook] ALERT_SEND_FAILED", {
      eventId: event.eventId,
      alertError,
    });
  }

  try {
    await updateEventToFailed({
      id: event.id,
      description,
      ...(fatal ? { failedCountSetter: MAX_EVENT_RETRY_WEBHOOK_COUNT + 1 } : {}),
    });
  } catch (updateError) {
    console.error("[razorpay-webhook] EVENT_MARK_FAILED_FAILED", {
      eventId: event.eventId,
      updateError,
    });
    return json(false, 500);
  }

  /**
   * 500, not the 404 this used to return for the non-fatal case. Both make
   * Razorpay retry, but 404 reads as "this route does not exist" to anyone
   * looking at delivery logs, which is the opposite of what happened.
   */
  return json(false, fatal ? 200 : 500);
}

/** The retry ladder has run out. Tell a human and stop asking Razorpay to retry. */
async function escalate({
  event,
  body,
}: {
  event: Events;
  body: RazorpayWebhookEvent;
}) {
  const notes = body?.payload?.order?.entity?.notes ?? undefined;
  const customerContact = body?.payload?.payment?.entity?.contact;
  const customerEmail = body?.payload?.payment?.entity?.email;

  const recipientEmail = resolveAlertRecipients(["admin", "dev"]);
  if (recipientEmail.length === 0) {
    // resolveAlertRecipients has already said why. Do not hand nodemailer an
    // empty `to:` — it accepts one silently, which is how this went unnoticed.
    console.error("[razorpay-webhook] ESCALATION_UNSENT — no recipients", {
      eventId: event.eventId,
    });
  } else {
    await sendConfirmationEmail({
      emailSubject: "🚨[MINAR:ERROR]: Unprocessable Event Alert.",
      recipientEmail,
      emailComponent: sendUnprocessableEventEmail({
        event: event.id,
        razerPayEventId: event.eventId,
        customerContact,
        customerEmail,
        notes,
      }),
    });
  }

  // 200: retrying is pointless now, and a human has been told.
  return json(true, 200);
}

/** The alert for a failure with no curated template of its own. */
async function sendUnhandledFailureAlert({
  event,
  description,
}: {
  event: Events;
  description: string;
}) {
  const recipientEmail = resolveAlertRecipients(["admin", "dev"]);
  if (recipientEmail.length === 0) return;

  await sendConfirmationEmail({
    emailSubject: "🚨[MINAR:ERROR]: Webhook failed for an unexpected reason.",
    recipientEmail,
    emailComponent: unhandledFailureEmailTemplate({
      eventId: event.id,
      razorpayEventId: event.eventId,
      failedCount: event.FailedCount,
      description,
    }),
  });
}
