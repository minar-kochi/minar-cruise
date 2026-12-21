/**
 * Phone numbers as customers type them ("98765 43210", "+91-98765-43210",
 * "09876543210") turned into what wa.me and tel: need.
 */

/** Country-code-prefixed digits for wa.me, or null when there is no usable number. */
export function whatsAppNumber(phone: string | null | undefined): string | null {
  const digits = phone?.replace(/\D/g, "").replace(/^0+/, "");
  if (!digits || digits.length < 10) return null;
  return digits.length === 10 ? `91${digits}` : digits;
}

/** `https://wa.me/<number>?text=…`, or null without a usable number. */
export function whatsAppLink(
  phone: string | null | undefined,
  text?: string,
): string | null {
  const n = whatsAppNumber(phone);
  if (!n) return null;
  return text ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : `https://wa.me/${n}`;
}

/** `tel:+<number>`, or null without a usable number. */
export function telLink(phone: string | null | undefined): string | null {
  const n = whatsAppNumber(phone);
  return n ? `tel:+${n}` : null;
}
