import { resolveAlertRecipients } from "@/lib/helpers/alertRecipients";
import { sendConfirmationEmail } from "@/lib/helpers/resend";
import { TEmail } from "./system-send-email";
import { bookingFailureEmailTemplate } from "./booking-failure-email-template";
import { ContaminatedNotesEmailTemplate } from "./notes-not-known";

type THandleErrorEmail = {
  emailPayload: TEmail;
};
export async function handleErrorEmail({ emailPayload }: THandleErrorEmail) {
  const emails = getReceiverEmail({ emailPayload });

  /**
   * Skip rather than hand nodemailer `to: []`, which it accepts silently.
   * `resolveAlertRecipients` has already logged why the list is empty; sending
   * anyway would turn a logged misconfiguration into an invisible one.
   */
  if (emails.length === 0) {
    console.error("[alerts] dropping webhook alert — no recipients", {
      type: emailPayload.type,
    });
    return;
  }

  switch (emailPayload.type) {
    case "FAILED_TO_CREATE_BOOKING": {
      await sendConfirmationEmail({
        emailSubject: "🚨[MINAR:ERROR]: Failed to create Booking.",
        recipientEmail: emails,
        emailComponent: bookingFailureEmailTemplate({
          ...emailPayload.payload,
        }),
      });
      break;
    }
    case "UNKNOWN_NOTES_EVENT": {
      await sendConfirmationEmail({
        emailSubject: "🚨[MINAR:ERROR]: Notes Contaminated or invalid.",
        recipientEmail: emails,
        emailComponent: ContaminatedNotesEmailTemplate({
          ...emailPayload.payload,
        }),
      });
      break;
    }
  }
}
/**
 * Kept as the name the webhook calls, but the resolution itself now lives in
 * `@/lib/helpers/alertRecipients` so the fallback chain is shared and unit
 * tested. The four `NEXT_PUBLIC_`/`DEV_EMAIL` names this used to read directly
 * are absent from the deployed `.env`, so this function returned `[]` for every
 * alert the webhook has ever raised.
 */
export function getReceiverEmail({ emailPayload }: THandleErrorEmail) {
  return resolveAlertRecipients(emailPayload.receiver);
}
