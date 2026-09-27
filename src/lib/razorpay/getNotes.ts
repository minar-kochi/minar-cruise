import { NOTES_VERSION, TRazorpayNotesV2 } from "@/Types/razorpay/type";
import { isProduction } from "../utils";

/**
 * The notes attached to a Razorpay order.
 *
 * Still the single builder, and still the only place notes are constructed —
 * but there is almost nothing left to build. The booking row is written first
 * and holds every detail; this just says which row.
 *
 * `Mode` is kept because it is what distinguishes a test-mode webhook delivery
 * from a live one in the alert emails, and it is ours, not the customer's.
 */
export function getNotes(data: { bookingId: string }): TRazorpayNotesV2 & {
  Mode?: string;
} {
  return {
    v: NOTES_VERSION,
    bookingId: data.bookingId,
    Mode: isProduction,
  };
}
