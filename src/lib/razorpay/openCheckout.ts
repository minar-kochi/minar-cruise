import { phoneNumberParser } from "@/lib/helpers/CommonBuisnessHelpers";

declare global {
  interface Window {
    Razorpay: any;
  }
}

/**
 * Widened to `string | number` throughout because that is what the Razorpay SDK's
 * own types hand back: `Orders.RazorpayOrder["amount"]` is `string | number`, and
 * note values are `string | number | null`. Narrowing here would only push a cast
 * into both call sites.
 */
type TOpenCheckout = {
  /** The order as returned by `createRazorPayIntent`. */
  order: { id: string; amount?: string | number | null };
  /**
   * The booking id minted at order-creation time and frozen into the Razorpay
   * notes. Held here rather than round-tripped through a URL, which is what the
   * old `callback_url` was for.
   */
  bookingId: string;
  customerName?: string | number | null;
  customerPhone?: string | number | null;
  customerEmail?: string | number | null;
  /** Package title, shown under the business name in the checkout modal. */
  description?: string | null;
  onPaid: (bookingId: string) => void;
  onDismiss?: () => void;
  /**
   * `user.releaseCheckoutHold`, called when the modal is closed unpaid so the
   * seats go back on sale immediately rather than when the hold lapses. Passed
   * in because this is a plain function and the tRPC mutation is a hook.
   */
  releaseHold?: (ids: { bookingId: string; orderId: string }) => void;
  /**
   * The card was declined, or Razorpay could not be opened at all.
   *
   * Without this, both are indistinguishable from the customer changing their
   * mind: a declined payment leaves the modal open showing Razorpay's own error,
   * and closing it fires `ondismiss`.
   */
  onFailed?: (reason: string) => void;
};

/**
 * The checkout script is loaded by a global `<Script async defer>` in
 * `(user)/layout.tsx`, so it is NOT guaranteed to be present when a customer
 * submits — a fast form fill on a slow connection races it.
 *
 * Before this guard, losing that race threw `TypeError: window.Razorpay is not a
 * constructor` inside the tRPC `onSuccess` callback. The Razorpay ORDER had
 * already been created by then, so the customer saw a loading toast, then
 * nothing at all, with a live order sitting in the dashboard.
 */
function isCheckoutScriptReady() {
  return typeof window !== "undefined" && typeof window.Razorpay === "function";
}

/** How long to wait for a slow `checkout.js` before giving up. */
const SCRIPT_WAIT_MS = 8000;
const SCRIPT_POLL_MS = 100;

async function waitForCheckoutScript(): Promise<boolean> {
  if (isCheckoutScriptReady()) return true;

  const deadline = Date.now() + SCRIPT_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, SCRIPT_POLL_MS));
    if (isCheckoutScriptReady()) return true;
  }
  return false;
}

/**
 * Open Razorpay checkout for a public booking.
 *
 * ## Why `handler` and not `callback_url`
 * `callback_url` puts Razorpay into redirect mode, and it answers by POSTing the
 * form back to that URL. `/success` is an App Router `page.tsx` with no route
 * handler, so it serves GET only and a POST lands on a 405 — the customer's
 * payment succeeds and they get an error page. `BookingLinkCheckout` worked this
 * out first and documents it; this is the same conclusion applied to the two
 * public forms.
 *
 * Staying in the SPA also means we already hold `bookingId`, so it never has to
 * travel through a query string. The old URLs interpolated it (and the customer's
 * email) unencoded — and the `/search` copy omitted `b_id` entirely, so every
 * booking made from that page landed on "No booking record was found".
 *
 * `name` is the BUSINESS name in Razorpay's modal, not the customer's. Both public
 * forms passed `notes.name` — the customer — so people were shown their own name
 * where the merchant should be.
 */
export async function openRazorpayCheckout({
  order,
  bookingId,
  customerName,
  customerPhone,
  customerEmail,
  description,
  onPaid,
  onDismiss,
  releaseHold,
  onFailed,
}: TOpenCheckout) {
  if (!(await waitForCheckoutScript())) {
    // The order exists in Razorpay but the customer cannot be shown a checkout.
    // Saying so is the only honest option — silence looks like the click did
    // nothing, and they will try again and create a second order.
    console.error("[razorpay] checkout.js did not load", { orderId: order.id });
    onFailed?.(
      "We couldn't open the payment window. Please check your connection and try again.",
    );
    return;
  }

  const checkout = new window.Razorpay({
    key: process.env.NEXT_PUBLIC_RAZORPAY_KEYID,
    amount: order.amount,
    currency: "INR",
    order_id: order.id,
    name: "Minar Cruise",
    description: description ?? undefined,
    prefill: {
      name: customerName != null ? String(customerName) : undefined,
      email: customerEmail != null ? String(customerEmail) : undefined,
      contact: phoneNumberParser(
        customerPhone != null ? String(customerPhone) : undefined,
      ),
    },
    theme: { color: "#e11d48" },
    handler: () => onPaid(bookingId),
    modal: {
      ondismiss: () => {
        releaseHold?.({ bookingId, orderId: order.id });
        onDismiss?.();
      },
    },
  });

  /**
   * A declined card is not the same thing as a customer who changed their mind.
   *
   * Nothing subscribed to this before, so both ended at `ondismiss` and the
   * customer got "Payment cancelled — your seats aren't booked yet." for a
   * failure that was the bank's, with no hint that retrying with another card
   * might work.
   *
   * Guarded because `.on` is only present on a real Razorpay instance.
   */
  checkout.on?.("payment.failed", (response: any) => {
    const reason =
      response?.error?.description ??
      "Your payment could not be completed. Please try another card or UPI app.";
    console.error("[razorpay] payment.failed", {
      orderId: order.id,
      code: response?.error?.code,
      step: response?.error?.step,
      reason: response?.error?.reason,
    });
    onFailed?.(reason);
  });

  checkout.open();
}
