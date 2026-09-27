/**
 * Business helpers that are not date-related.
 *
 * `selectFromTimeAndToTimeFromScheduleOrPackages` used to live here — it
 * resolved a schedule time by falling back through four nullable strings at
 * every read, and rendered a bare " - " when none of them parsed. That question
 * is answered once at write time now (see lib/helpers/scheduleInstants.ts), and
 * display goes through `formatIstRange`.
 */
const COUNTRY_CODE = "+91";

/**
 * Normalise a contact number to `+91XXXXXXXXXX` for the Razorpay checkout prefill.
 *
 * The old version prefixed `+91` to anything not starting with `0`, which meant
 * a number the customer had already entered with its country code came back as
 * `+91+919876543210` — Razorpay then rejected the prefill and the customer had
 * to retype it in the payment modal.
 *
 * Handles the four forms people actually type: bare (`9876543210`), STD-prefixed
 * (`09876543210`), already international (`+919876543210`), and international
 * without the plus (`919876543210`). Whitespace, dashes and brackets are
 * stripped first, because a pasted number usually carries some.
 *
 * Returns null for anything empty, and returns the cleaned number unchanged when
 * it carries some other country's code — guessing India for a foreign number
 * would be worse than leaving it alone.
 */
export const phoneNumberParser = (contact: string | undefined) => {
  if (!contact) return null;

  const cleaned = contact.replace(/[\s\-()]/g, "");
  if (!cleaned) return null;

  if (cleaned.startsWith(COUNTRY_CODE)) return cleaned;

  // Some other country's code — leave it be rather than mangling it.
  if (cleaned.startsWith("+")) return cleaned;

  // "91XXXXXXXXXX": the country code without its plus.
  if (cleaned.length === 12 && cleaned.startsWith("91")) {
    return `${COUNTRY_CODE}${cleaned.slice(2)}`;
  }

  // Domestic STD prefix.
  if (cleaned.startsWith("0")) {
    return `${COUNTRY_CODE}${cleaned.slice(1)}`;
  }

  return `${COUNTRY_CODE}${cleaned}`;
};
