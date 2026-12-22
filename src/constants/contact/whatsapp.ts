/**
 * The public WhatsApp number, set by NEXT_PUBLIC_WHATSAPP_CUSTOMER_SUPPORT_NUMBER.
 *
 * Import from here instead of reading the variable directly. NEXT_PUBLIC_ values
 * are inlined at build time, so changing the number needs a rebuild.
 */

/** Digits with the country code, as wa.me needs them. Ten digits are taken as Indian. */
function toWhatsappNumber(value: string | undefined): string | null {
  const digits = value?.replace(/\D/g, "").replace(/^0+/, "");
  if (!digits || digits.length < 10) return null;
  return digits.length === 10 ? `91${digits}` : digits;
}

/** For example "919876543210", or null when the variable is unset or unusable. */
export const whatsappNumber = toWhatsappNumber(
  process.env.NEXT_PUBLIC_WHATSAPP_CUSTOMER_SUPPORT_NUMBER,
);

/** Link that opens a chat, or null when there is no usable number. */
export const whatsappUrl = whatsappNumber
  ? `https://wa.me/${whatsappNumber}`
  : null;
