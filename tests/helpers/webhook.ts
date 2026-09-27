/**
 * Drives the real webhook route.
 *
 * Two details are load-bearing:
 *
 * 1. The body is serialised ONCE, and the signature is computed over that exact
 *    string — the same string that becomes the request body. This is what
 *    Razorpay does, and it is the only way the test can disagree with the
 *    implementation.
 *
 *    The earlier version signed `JSON.stringify(body)` while separately
 *    serialising for the request, mirroring a bug in production: the route
 *    parsed first and HMAC'd the re-serialised object. Signing and verifying
 *    the same round trip means the two always agreed, so the suite validated
 *    the implementation against itself and could never catch a payload whose
 *    raw form differs from its round trip. `postRawWebhook` below exists to
 *    exercise exactly that case.
 *
 * 2. The route reads its headers from `headers()`, not from the NextRequest it
 *    is passed, so the call has to happen inside the AsyncLocalStorage scope
 *    that tests/setup/next-headers.ts provides.
 */
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/webhook/v2/razorpay/route";
import { withRequestScope } from "../setup/next-headers";

const WEBHOOK_URL = "http://localhost:3025/api/webhook/v2/razorpay";

/**
 * route.ts is declared as `POST(request, res: NextResponse)`. Next never passes
 * a second argument to a route handler and the body never reads one, so the
 * parameter is vestigial — narrowed here rather than fabricating a NextResponse
 * to satisfy it.
 */
const handler = POST as unknown as (request: NextRequest) => Promise<Response>;

/** HMAC over the literal bytes that will be sent, exactly as Razorpay signs. */
export function signRaw(rawBody: string, secret?: string): string {
  const hmac = crypto.createHmac(
    "sha256",
    secret ?? process.env.RAZORPAY_WEBHOOK_SECRET!,
  );
  hmac.update(rawBody, "utf8");
  return hmac.digest("hex");
}

export function signBody(body: unknown, secret?: string): string {
  return signRaw(JSON.stringify(body), secret);
}

export type WebhookResult = {
  status: number;
  body: { success?: boolean } & Record<string, unknown>;
};

export async function postWebhook(
  body: unknown,
  opts: {
    eventId: string;
    /** Overrides the computed signature — pass a wrong one to test rejection. */
    signature?: string;
    /** Omits the signature header entirely. */
    omitSignature?: boolean;
    /** Omits the idempotency key header entirely. */
    omitEventId?: boolean;
  },
): Promise<WebhookResult> {
  // Serialised once: this exact string is both signed and sent.
  return postRawWebhook(JSON.stringify(body), opts);
}

/**
 * Post a body whose raw form is chosen by the caller.
 *
 * Needed because `JSON.stringify(JSON.parse(raw))` is not `raw` in general, and
 * that difference is precisely what the signature check has to survive: Razorpay
 * escapes non-ASCII as `\uXXXX`, and `JSON.parse` reorders integer-like keys.
 */
export async function postRawWebhook(
  rawBody: string,
  opts: {
    eventId: string;
    /** Overrides the computed signature — pass a wrong one to test rejection. */
    signature?: string;
    /** Omits the signature header entirely. */
    omitSignature?: boolean;
    /** Omits the idempotency key header entirely. */
    omitEventId?: boolean;
  },
): Promise<WebhookResult> {
  const headers = new Headers({ "content-type": "application/json" });
  if (!opts.omitSignature) {
    headers.set("X-Razorpay-Signature", opts.signature ?? signRaw(rawBody));
  }
  if (!opts.omitEventId) {
    headers.set("x-razorpay-event-id", opts.eventId);
  }

  const request = new NextRequest(WEBHOOK_URL, {
    method: "POST",
    headers,
    body: rawBody,
  });

  const response = await withRequestScope({ headers }, () => handler(request));

  return {
    status: response.status,
    body: (await response.json()) as WebhookResult["body"],
  };
}
