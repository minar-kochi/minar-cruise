/**
 * Who actually receives an alert when a paid booking fails.
 *
 * This is the least glamorous file in the suite and the one that decides whether
 * any of the others matter operationally. Every failure path in the webhook ends
 * in "and then a human is told" — and until this was written, that sentence was
 * false in production: all four addresses `getReceiverEmail` read were absent
 * from `.env`, so the recipient list was `[]` and nodemailer was handed `to: []`
 * without complaint.
 *
 * `vitest.config.mts` pins all four addresses so the rest of the suite can
 * assert on mail, which means every test here has to `stubEnv` its way back to
 * an unconfigured world. `vi.unstubAllEnvs()` in `afterEach` is mandatory —
 * without it the stubs leak into every later file in the `unit` project.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALERT_RECIPIENT_ENV,
  resolveAlertRecipients,
} from "@/lib/helpers/alertRecipients";

/** Clear every name the resolver knows about, including the fallbacks. */
function clearAllAlertEnv() {
  for (const names of Object.values(ALERT_RECIPIENT_ENV)) {
    for (const name of names) vi.stubEnv(name, "");
  }
  vi.stubEnv("ADMIN_EMAIL", "");
  vi.stubEnv("BUSINESS_EMAIL", "");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("resolveAlertRecipients", () => {
  it("reads the dedicated ALERT_* name in preference to the NEXT_PUBLIC_ one", () => {
    clearAllAlertEnv();
    vi.stubEnv("ALERT_ADMIN_EMAIL", "ops@minar.invalid");
    vi.stubEnv("NEXT_PUBLIC_ADMIN_EMAIL", "leaked-into-the-bundle@minar.invalid");

    expect(resolveAlertRecipients(["admin"])).toEqual(["ops@minar.invalid"]);
  });

  it("still honours the deprecated NEXT_PUBLIC_ name", () => {
    // The whole point of keeping the fallback: an existing deployment that has
    // only the NEXT_PUBLIC_ name set must not lose alerting on upgrade.
    clearAllAlertEnv();
    vi.stubEnv("NEXT_PUBLIC_ADMIN_EMAIL", "admin@minar.invalid");

    expect(resolveAlertRecipients(["admin"])).toEqual(["admin@minar.invalid"]);
  });

  /**
   * THE REGRESSION THIS FILE EXISTS FOR.
   *
   * `ADMIN_EMAIL` and `BUSINESS_EMAIL` are the two addresses that are actually
   * populated in the real `.env`. Before the fallback existed, a deployment with
   * exactly today's `.env` resolved every alert to `[]` — the failure emails for
   * "customer paid and got no booking" went nowhere at all.
   */
  it("falls back to ADMIN_EMAIL when no role-specific address is configured", () => {
    clearAllAlertEnv();
    vi.stubEnv("ADMIN_EMAIL", "owner@minar.invalid");

    expect(resolveAlertRecipients(["admin", "dev", "system"])).toEqual([
      "owner@minar.invalid",
    ]);
  });

  it("falls back to BUSINESS_EMAIL when even ADMIN_EMAIL is unset", () => {
    clearAllAlertEnv();
    vi.stubEnv("BUSINESS_EMAIL", "hello@minar.invalid");

    expect(resolveAlertRecipients(["booking"])).toEqual(["hello@minar.invalid"]);
  });

  it("returns nothing and says so loudly when there is no address anywhere", () => {
    clearAllAlertEnv();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(resolveAlertRecipients(["admin"])).toEqual([]);

    // An empty list must never be silent — a silent [] is the original bug.
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls.flat().join(" ")).toMatch(/NO_RECIPIENTS/);
  });

  it("dedupes when two roles resolve to the same inbox", () => {
    clearAllAlertEnv();
    vi.stubEnv("ALERT_ADMIN_EMAIL", "one@minar.invalid");
    vi.stubEnv("ALERT_DEV_EMAIL", "one@minar.invalid");

    expect(resolveAlertRecipients(["admin", "dev"])).toEqual(["one@minar.invalid"]);
  });

  it("drops whitespace-only values rather than mailing to a blank string", () => {
    clearAllAlertEnv();
    vi.stubEnv("ALERT_ADMIN_EMAIL", "   ");
    vi.stubEnv("ALERT_DEV_EMAIL", "dev@minar.invalid");

    expect(resolveAlertRecipients(["admin", "dev"])).toEqual(["dev@minar.invalid"]);
  });

  it("trims stray whitespace, which .env files collect", () => {
    clearAllAlertEnv();
    vi.stubEnv("ALERT_ADMIN_EMAIL", "  admin@minar.invalid  ");

    expect(resolveAlertRecipients(["admin"])).toEqual(["admin@minar.invalid"]);
  });

  it("keeps the caller's role order, so the primary owner is the first To:", () => {
    clearAllAlertEnv();
    vi.stubEnv("ALERT_ADMIN_EMAIL", "admin@minar.invalid");
    vi.stubEnv("ALERT_BOOKING_EMAIL", "booking@minar.invalid");

    expect(resolveAlertRecipients(["booking", "admin"])).toEqual([
      "booking@minar.invalid",
      "admin@minar.invalid",
    ]);
  });

  it("resolves an empty role list to nothing without touching the fallbacks", () => {
    clearAllAlertEnv();
    vi.stubEnv("ADMIN_EMAIL", "owner@minar.invalid");

    // No roles asked for means no alert was intended — the fallback must not
    // manufacture a recipient out of nothing.
    expect(resolveAlertRecipients([])).toEqual([]);
  });
});
