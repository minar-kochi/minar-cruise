import crypto from "crypto";

/**
 * HMAC-SHA256 a Razorpay webhook body with the webhook secret.
 *
 * ## Takes the RAW request body, never a parsed object
 *
 * Razorpay signs the exact bytes it puts on the wire. This function used to take
 * `any` and call `JSON.stringify(data)` on it, and the route called it with the
 * result of `request.json()` — so the digest was computed over a re-serialisation
 * of the payload rather than the payload.
 *
 * That agrees with Razorpay only by luck. A `JSON.parse → JSON.stringify` round
 * trip is not byte-preserving:
 *
 *   - `\uXXXX` escapes collapse to the literal character (Razorpay escapes
 *     non-ASCII in customer names and package titles);
 *   - integer-like object keys are reordered to numeric-ascending, and Razorpay
 *     notes carry operator-supplied keys;
 *   - float formatting normalises (`1.0` → `1`, `1e2` → `100`);
 *   - any whitespace or indentation is dropped.
 *
 * Any one of those makes a genuine webhook fail verification. The route answers a
 * failed verification with 200, so Razorpay never retries and a paid booking is
 * lost silently. Hence `string`, not `any` — the type is what keeps a parsed
 * object from being passed again.
 */
export function generateSignature(rawBody: string) {
  const hmac = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!);
  hmac.update(rawBody, "utf8");
  return hmac.digest("hex");
}

/**
 * Constant-time comparison of the computed digest against the incoming header.
 *
 * `crypto.timingSafeEqual` throws when the two buffers differ in length, so the
 * length check is a guard rather than an optimisation — and it leaks nothing a
 * caller could not already tell from the header they sent.
 */
export function verifyWebhookSignature(
  rawBody: string,
  incomingSignature: string,
) {
  const expected = Buffer.from(generateSignature(rawBody), "utf8");
  const received = Buffer.from(incomingSignature, "utf8");

  if (expected.length !== received.length) return false;
  return crypto.timingSafeEqual(expected, received);
}
