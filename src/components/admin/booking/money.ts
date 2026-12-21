// Area-local display helpers for booking money. Formatting only: amounts are
// never rounded for anything but display.

const INR = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Whole rupees (the Payments columns): 5200 -> "₹5,200". */
export function formatRupees(amount: number | null | undefined): string {
  return INR.format(amount ?? 0);
}

/** Paise (booking-link quotes): 520000 -> "₹5,200". */
export function formatPaise(paise: number | null | undefined): string {
  return INR.format((paise ?? 0) / 100);
}

/**
 * Where a booking's money stands, from the amounts — never from the payment
 * mode. The badge used to read "Not paid" whenever "Paid via" was blank, so an
 * offline booking with a fare and no mode typed in looked unpaid whatever had
 * been collected, and one with a mode typed in looked paid with nothing taken.
 */
type TPaymentAmounts =
  | { advancePaid: number; totalAmount: number; modeOfPayment?: string | null }
  | null
  | undefined;

/**
 * Money actually in hand for a booking. The public online checkout takes the
 * whole fare and leaves advancePaid at 0 — the same reading
 * src/lib/helpers/ticket.ts makes — so a raw `advancePaid` shows ₹0 against a
 * booking that was paid in full. Every amount on the booking screens goes
 * through this, so the badge, the row and the page total cannot disagree.
 */
export function collectedAmount(payment: TPaymentAmounts): number {
  if (!payment) return 0;
  return payment.modeOfPayment === "ONLINE" && payment.advancePaid === 0
    ? payment.totalAmount
    : payment.advancePaid;
}

export function paymentState(
  payment: TPaymentAmounts,
): { tone: "success" | "warning" | "neutral"; label: string } {
  if (!payment || payment.totalAmount <= 0) {
    return { tone: "neutral", label: "No fare set" };
  }
  const collected = collectedAmount(payment);
  const due = payment.totalAmount - collected;
  if (due <= 0) return { tone: "success", label: "Paid in full" };
  if (collected > 0) {
    return { tone: "warning", label: `${formatRupees(due)} due` };
  }
  return { tone: "warning", label: `${formatRupees(due)} due, nothing paid yet` };
}
