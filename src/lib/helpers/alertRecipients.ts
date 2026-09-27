/**
 * Who receives an operational alert, resolved once so every caller agrees.
 *
 * ## The bug this replaces
 *
 * `getReceiverEmail` read exactly four names — `NEXT_PUBLIC_ADMIN_EMAIL`,
 * `NEXT_PUBLIC_BOOKING_EMAIL`, `NEXT_PUBLIC_SYSTEM_EMAIL` and `DEV_EMAIL` — and
 * **none of them is set in the deployed `.env`** (the third is not even in
 * `.env.example`). So it returned `[]`, `sendConfirmationEmail` handed nodemailer
 * `to: []`, and nodemailer accepted it without complaint. Every "a customer paid
 * and got no booking" alert the webhook has ever raised went nowhere.
 *
 * That is the worst possible failure shape: the code reads as though someone is
 * being told, so nobody went looking.
 *
 * ## Why the `NEXT_PUBLIC_` prefix was the root cause, not a typo
 *
 * Next inlines `process.env.NEXT_PUBLIC_*` at **build** time — in server code
 * too. A value absent from the build environment is compiled to `undefined` no
 * matter what the runtime environment holds, so these could never be fixed by
 * editing `.env` on the server. They also have no business being in the client
 * bundle: they are internal ops inboxes.
 *
 * Hence a dedicated non-public name per role, with the old `NEXT_PUBLIC_` one
 * kept as a fallback so an existing deployment that happens to have it set does
 * not lose alerting on upgrade.
 *
 * ## Why this does not throw when unconfigured
 *
 * `route.ts` throws at import when `RAZORPAY_WEBHOOK_SECRET` is missing, and
 * that is right — without it the endpoint cannot do its job at all. A missing
 * alert address is a different class of problem: throwing here would take the
 * whole webhook down and lose every booking, trading a silent alerting failure
 * for a loud revenue failure. That is strictly worse, and it is the same shape
 * of mistake as the bug above.
 *
 * So: fall back as far as possible, and when even that fails, log conspicuously
 * rather than dying. `tests/unit/env-example-contract.test.ts` is what makes the
 * misconfiguration fail loudly somewhere it is free to fail — CI.
 */

export type TAlertReceiver = "system" | "dev" | "admin" | "booking";

/**
 * Per role, the environment names to try in order.
 *
 * First entry is the name to use going forward; second is the legacy
 * `NEXT_PUBLIC_` name kept only for backwards compatibility.
 */
export const ALERT_RECIPIENT_ENV: Record<TAlertReceiver, readonly string[]> = {
  admin: ["ALERT_ADMIN_EMAIL", "NEXT_PUBLIC_ADMIN_EMAIL"],
  booking: ["ALERT_BOOKING_EMAIL", "NEXT_PUBLIC_BOOKING_EMAIL"],
  system: ["ALERT_SYSTEM_EMAIL", "NEXT_PUBLIC_SYSTEM_EMAIL"],
  dev: ["ALERT_DEV_EMAIL", "DEV_EMAIL"],
} as const;

/**
 * Last-resort inboxes, tried in order when no role-specific address resolves.
 *
 * Both are populated in the real `.env` today, which is what turns "nobody is
 * told" into "the owner is told" with no ops work required. An alert reaching a
 * slightly-too-general inbox beats an alert reaching nobody.
 */
const FALLBACK_ENV = ["ADMIN_EMAIL", "BUSINESS_EMAIL"] as const;

function readEnv(names: readonly string[]): string | null {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

/**
 * The addresses to put in `To:` for an alert aimed at `receivers`.
 *
 * Order follows the caller's role order, so the party who most owns the problem
 * is the first recipient. Duplicates are collapsed — two roles pointing at one
 * inbox should not mail it twice.
 *
 * Returns `[]` only when nothing at all is configured, and never silently:
 * callers must skip the send rather than pass `[]` to nodemailer.
 */
export function resolveAlertRecipients(receivers: TAlertReceiver[]): string[] {
  // No roles asked for means no alert was intended. Do not let the fallback
  // manufacture a recipient out of an empty request.
  if (receivers.length === 0) return [];

  const resolved: string[] = [];
  const missing: TAlertReceiver[] = [];

  for (const receiver of receivers) {
    const value = readEnv(ALERT_RECIPIENT_ENV[receiver] ?? []);
    if (value) resolved.push(value);
    else missing.push(receiver);
  }

  if (resolved.length === 0) {
    const fallback = readEnv(FALLBACK_ENV);
    if (fallback) {
      console.error(
        "[alerts] RECIPIENTS_UNCONFIGURED — falling back to a general inbox",
        { receivers, missing, fallbackFrom: FALLBACK_ENV },
      );
      return [fallback];
    }

    console.error(
      "[alerts] NO_RECIPIENTS — this alert has been DROPPED. Set " +
        `${ALERT_RECIPIENT_ENV.admin[0]} (or ADMIN_EMAIL) to receive it.`,
      { receivers },
    );
    return [];
  }

  if (missing.length > 0) {
    console.warn("[alerts] some alert roles are unconfigured", { missing });
  }

  return Array.from(new Set(resolved));
}
