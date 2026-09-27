import Razorpay from "razorpay";

const { NEXT_PUBLIC_RAZORPAY_KEYID, RAZORPAY_KEY_SECRET } = process.env;
if (!NEXT_PUBLIC_RAZORPAY_KEYID || !RAZORPAY_KEY_SECRET) {
  throw new Error(
    "Please ensure NEXT_PUBLIC_RAZORPAY_KEYID or RAZORPAY_KEY_SECRET  is defined in env",
  );
}
export const $RazorPay = new Razorpay({
  key_id: process.env.NEXT_PUBLIC_RAZORPAY_KEYID!,
  key_secret: RAZORPAY_KEY_SECRET,
});

// Signature helpers live in `@/lib/helpers/signature`. A second copy used to sit
// here, unused and with the same JSON.stringify bug; one implementation only.
