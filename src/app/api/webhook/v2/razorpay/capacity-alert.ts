import { Events } from "@prisma/client";
import { sendConfirmationEmail } from "@/lib/helpers/resend";
import { resolveAlertRecipients } from "@/lib/helpers/alertRecipients";
import { capacityAnomalyEmailTemplate } from "./capacity-anomaly-email";
import type { ScheduleAssessment } from "./capacity-guard";
import type { PaymentEntity } from "./razer-pay-order-paid.types";

/**
 * Tell a human that a paid booking landed on a full or closed sailing.
 *
 * Runs after the transaction has committed and swallows everything: the booking
 * exists and the customer has been charged, so a mail failure must not turn a
 * recorded anomaly into a failed delivery. The `Events` row is the durable
 * record; this email is what makes someone look at it today rather than at the
 * quayside.
 *
 * Lifted out of handle-existing-schedule-order.ts when the two order paths
 * collapsed into one. Its inputs now come from the BOOKING ROW rather than from
 * the Razorpay notes — the notes no longer carry a customer name or email.
 */
export async function alertOnCapacityAnomaly({
  assessment,
  scheduleId,
  bookingId,
  event,
  packageTitle,
  paymentEntity,
  customerName,
  customerEmail,
  scheduledDate,
}: {
  assessment: ScheduleAssessment;
  scheduleId: string;
  bookingId: string;
  event: Events;
  packageTitle: string;
  paymentEntity: PaymentEntity;
  customerName: string;
  customerEmail: string;
  scheduledDate: string;
}) {
  try {
    console.error(
      "[razorpay:order.paid] capacity/status anomaly at payment time",
      {
        eventId: event.id,
        bookingId,
        scheduleId,
        anomalies: assessment.anomalies,
        seatsAfter: assessment.seatsAfter,
        maxBoatSeat: assessment.maxBoatSeat,
        slotStatus: assessment.slotStatus,
      },
    );

    // "admin" and "booking": this is an operations problem — someone has to move
    // a party, add a boat, or phone the customer — not a developer one.
    const recipientEmail = resolveAlertRecipients(["admin", "booking"]);
    if (recipientEmail.length === 0) return;

    await sendConfirmationEmail({
      emailSubject: "🚨[MINAR:ERROR]: Capacity exceeded on a paid booking.",
      recipientEmail,
      emailComponent: capacityAnomalyEmailTemplate({
        assessment,
        scheduleId,
        bookingId,
        packageTitle,
        scheduledDate,
        customerName,
        customerEmail,
        customerContact: paymentEntity?.contact ?? "",
        razorpayEventId: event.eventId,
      }),
    });
  } catch (error) {
    console.error(
      "[razorpay:order.paid] capacity alert failed — booking stands",
      error,
    );
  }
}
