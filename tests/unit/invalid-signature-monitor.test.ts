/**
 * The burst detector behind the webhook's signature-failure alerting.
 *
 * What is being pinned is the *shape* of the compromise: every failure logs, but
 * only a sustained burst mails, and mail is capped at one per cooldown. Getting
 * either half wrong is a real bug — no alert means a secret rotation is
 * invisible, and an uncapped alert turns an unauthenticated endpoint into a mail
 * amplifier aimed at the owner.
 *
 * Uses fake timers rather than real waits because the cooldown is an hour.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  INVALID_SIGNATURE_MARKER,
  __resetInvalidSignatureMonitor,
  recordInvalidSignature,
} from "@/app/api/webhook/v2/razorpay/invalid-signature-monitor";
import { mailMock } from "../setup/mocks";

const THRESHOLD = 5;
const COOLDOWN_MS = 60 * 60_000;
const WINDOW_MS = 15 * 60_000;

let errorSpy: ReturnType<typeof vi.spyOn>;

/**
 * `vi.spyOn(console, "error")` widens its recorded arguments, so the calls are
 * narrowed once here rather than at every assertion.
 */
const markerCalls = () =>
  (errorSpy.mock.calls as unknown[][]).filter(
    (c) => c[0] === INVALID_SIGNATURE_MARKER,
  );

beforeEach(() => {
  __resetInvalidSignatureMonitor();
  mailMock.reset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-27T10:00:00.000Z"));
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const fail = (n: number) => {
  for (let i = 0; i < n; i++) recordInvalidSignature(`evt_${i}`);
};

describe("the log marker", () => {
  it("is emitted for every failure, not just the ones that alert", () => {
    fail(3);
    expect(markerCalls()).toHaveLength(3);
  });

  it("carries a rising count so the rate is visible in logs alone", () => {
    fail(3);
    const counts = markerCalls().map(
      (c) => (c[1] as { countInWindow: number }).countInWindow,
    );
    expect(counts).toEqual([1, 2, 3]);
  });

  it("never logs the request body or the signature", () => {
    // Both are attacker-controlled and this line lands in shared log storage.
    recordInvalidSignature("evt_1");
    const [, detail] = markerCalls()[0];
    expect(Object.keys(detail as object).sort()).toEqual([
      "countInWindow",
      "eventId",
      "windowMinutes",
    ]);
  });
});

describe("the alert email", () => {
  it("stays silent below the threshold — a lone probe is not an incident", () => {
    fail(THRESHOLD - 1);
    expect(mailMock.callCount()).toBe(0);
  });

  it("fires once when a burst crosses the threshold", () => {
    fail(THRESHOLD);
    expect(mailMock.callCount()).toBe(1);
    expect(mailMock.subjects()[0]).toMatch(/signatures are failing/i);
  });

  it("does not fire again inside the cooldown, however hard it is hit", () => {
    // This is the anti-amplifier property: an attacker POSTing garbage in a loop
    // must not be able to generate mail volume.
    fail(THRESHOLD);
    expect(mailMock.callCount()).toBe(1);

    fail(500);
    expect(mailMock.callCount()).toBe(1);
  });

  it("fires again once the cooldown has elapsed", () => {
    fail(THRESHOLD);
    expect(mailMock.callCount()).toBe(1);

    vi.setSystemTime(new Date(Date.now() + COOLDOWN_MS + 1));
    fail(THRESHOLD);
    expect(mailMock.callCount()).toBe(2);
  });

  it("never puts request content in the alert", () => {
    fail(THRESHOLD);
    const args = mailMock.sendConfirmationEmail.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(args.emailComponent)).not.toMatch(/evt_/);
  });
});

describe("the rolling window", () => {
  it("resets the count when the window rolls over", () => {
    // Four failures spread over an afternoon are not a rotation; four in a
    // minute are. Without the reset, any endpoint that sees occasional garbage
    // would eventually alert for no reason.
    fail(THRESHOLD - 1);
    vi.setSystemTime(new Date(Date.now() + WINDOW_MS + 1));

    recordInvalidSignature("evt_after_window");

    const counts = markerCalls().map(
      (c) => (c[1] as { countInWindow: number }).countInWindow,
    );
    expect(counts.at(-1)).toBe(1);
    expect(mailMock.callCount()).toBe(0);
  });
});
