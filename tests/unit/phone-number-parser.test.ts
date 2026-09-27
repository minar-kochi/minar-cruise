/**
 * The contact number handed to the Razorpay checkout prefill.
 *
 * Worth pinning because the failure is invisible from the code: a malformed
 * prefill is not an error, Razorpay just ignores it and the customer retypes
 * their number in the payment modal. Nobody reports that as a bug.
 */
import { describe, expect, it } from "vitest";
import { phoneNumberParser } from "@/lib/helpers/CommonBuisnessHelpers";

describe("phoneNumberParser", () => {
  it("adds the country code to a bare ten-digit number", () => {
    expect(phoneNumberParser("9876543210")).toBe("+919876543210");
  });

  it("swaps a domestic STD zero for the country code", () => {
    expect(phoneNumberParser("09876543210")).toBe("+919876543210");
  });

  /**
   * THE REGRESSION. The old rule was "prefix +91 unless it starts with 0", so a
   * number the customer had already entered in international form came back as
   * `+91+919876543210`.
   */
  it("leaves a number that already carries +91 alone", () => {
    expect(phoneNumberParser("+919876543210")).toBe("+919876543210");
  });

  it("adds the plus to a country code entered without one", () => {
    expect(phoneNumberParser("919876543210")).toBe("+919876543210");
  });

  it("strips the punctuation a pasted number arrives with", () => {
    expect(phoneNumberParser("+91 98765-43210")).toBe("+919876543210");
    expect(phoneNumberParser("(098) 765 43210")).toBe("+919876543210");
  });

  it("does not claim a foreign number for India", () => {
    // Guessing +91 for a number that says +44 is worse than leaving it be.
    expect(phoneNumberParser("+447700900123")).toBe("+447700900123");
  });

  it("returns null for nothing at all", () => {
    expect(phoneNumberParser(undefined)).toBeNull();
    expect(phoneNumberParser("")).toBeNull();
    expect(phoneNumberParser("   ")).toBeNull();
  });

  it("does not mistake a ten-digit number starting 91 for a country code", () => {
    // 9188888888 is a legitimate mobile number; only 12 digits means "91 + 10".
    expect(phoneNumberParser("9188888888")).toBe("+919188888888");
  });
});
