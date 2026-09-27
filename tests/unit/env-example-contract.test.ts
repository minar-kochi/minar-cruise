/**
 * `.env.example` is the only documentation of what a deployment needs.
 *
 * This is as close as a test can get to proving production is configured: `.env`
 * is gitignored, so the suite cannot read it, and the values that matter are
 * absent from CI by design. What CAN be checked is that every name the code
 * requires is at least *written down* — which is exactly the gap that let
 * `NEXT_PUBLIC_SYSTEM_EMAIL` be read by `handle-order.ts` while appearing in
 * neither `.env` nor `.env.example`, so the "system" alert role was unreachable
 * in every environment that has ever existed.
 *
 * A missing name here is a five-second fix. A missing name in production is a
 * customer who paid and got no booking, with nobody told.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALERT_RECIPIENT_ENV } from "@/lib/helpers/alertRecipients";

const envExample = readFileSync(
  path.resolve(__dirname, "../../.env.example"),
  "utf8",
);

/** Declared names, ignoring commented-out lines and values. */
const declared = new Set(
  envExample
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split("=")[0].trim())
    .filter(Boolean),
);

describe(".env.example documents every name the code reads", () => {
  it.each(Object.entries(ALERT_RECIPIENT_ENV).flatMap(([role, names]) =>
    names.map((name) => [role, name] as const),
  ))("documents %s's address %s", (_role, name) => {
    expect(declared).toContain(name);
  });

  it("documents the last-resort inboxes the fallback depends on", () => {
    // resolveAlertRecipients leans on these when no role-specific address is
    // set. If they were undocumented too, the fallback would be a fiction.
    expect(declared).toContain("ADMIN_EMAIL");
    expect(declared).toContain("BUSINESS_EMAIL");
  });

  /**
   * `prisma/schema.prisma` declares `directUrl = env("DIRECT_URL")`, and the
   * Prisma CLI hard-errors when it is unset — so a fresh clone following
   * `.env.example` could not run a single Prisma command.
   */
  it("documents DIRECT_URL, without which no Prisma command runs", () => {
    expect(declared).toContain("DIRECT_URL");
  });

  it("documents the Razorpay keys the payment path reads at module scope", () => {
    // RazorPay.ts and route.ts both throw at import when these are missing, so
    // an undocumented one is a boot failure rather than a degraded mode.
    expect(declared).toContain("NEXT_PUBLIC_RAZORPAY_KEYID");
    expect(declared).toContain("RAZORPAY_KEY_SECRET");
    expect(declared).toContain("RAZORPAY_WEBHOOK_SECRET");
  });

  it("documents the reCAPTCHA pair that gates every booking mutation", () => {
    // verifyRecaptcha runs on createRazorPayIntent. Neither name was in
    // .env.example, so a fresh deployment silently skipped captcha entirely.
    expect(declared).toContain("RECAPTCHA_SITE_SECRET");
    expect(declared).toContain("NEXT_PUBLIC_RECAPTCHA_SITE_KEY");
  });
});
