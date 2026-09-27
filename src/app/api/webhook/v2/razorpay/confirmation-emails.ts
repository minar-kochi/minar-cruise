import { Booking, Payments, Schedule, User } from "@prisma/client";
import { sendConfirmationEmail } from "@/lib/helpers/resend";
import { BookingConfirmationEmailForUser } from "@/components/services/email/EmailService";
import { BookingConfirmationEmailForAdmin } from "@/components/services/BookingConfirmationEmailForAdmin";
import { TGetPackageTimeAndDuration } from "@/db/data/dto/package";
import {
  dayKeyOfDateColumn,
  formatDayKey,
  formatIstDate,
  formatIstTime,
} from "@/lib/datetime";
import type { PaymentEntity } from "./razer-pay-order-paid.types";

/**
 * The customer's confirmation and the admin's notification.
 *
 * Lifted out of handle-existing-schedule-order.ts when the two order paths
 * collapsed. Every field now comes from the persisted rows rather than from the
 * Razorpay notes, which no longer carry a name, an email or a headcount.
 *
 * Swallows its own failures: the booking is paid and recorded before this runs,
 * so a Resend outage must not fail the delivery and trigger a retry that would
 * confirm nothing new.
 */
export async function sendBookingConfirmationEmails({
  booking,
  packageDetail,
  paymentEntity,
}: {
  booking: Booking & {
    schedule: Schedule;
    user: User;
    payment: Payments | null;
  };
  packageDetail: TGetPackageTimeAndDuration | null;
  paymentEntity: PaymentEntity;
}) {
  const payment = booking.payment;
  if (!payment) return;

  /**
   * Read back from the Payments row rather than recomputed from the order.
   *
   * The recompute this replaces passed no rate to `calculateGSTFromInclusive`,
   * so it silently used the GST_RATE constant and ignored the admin's
   * TaxConfiguration. Reading the persisted figures keeps the email and the
   * Payments row in agreement by construction.
   */
  const totalAmountRupees = payment.totalAmount;
  // Zero for every fully-paid booking, so the split stays hidden there.
  const collected = payment.advancePaid ?? 0;
  const amountPaid = collected > 0 ? collected : totalAmountRupees;
  const balanceDue = Math.max(0, totalAmountRupees - amountPaid);

  const scheduleDate = formatDayKey(
    dayKeyOfDateColumn(booking.schedule.day),
    "date",
  );
  const email = booking.user.email ?? "";

  try {
    await Promise.all([
      sendConfirmationEmail({
        recipientEmail: email,
        fromEmail: process.env.NEXT_PUBLIC_BOOKING_EMAIL!,
        emailSubject: "Minar: Your Booking has Confirmed",
        emailComponent: BookingConfirmationEmailForUser({
          adult: booking.numOfAdults,
          child: booking.numOfChildren,
          infant: booking.numOfBaby,
          packageTitle: `${packageDetail?.title ?? "--"} `,
          status: "Confirmed",
          totalAmount: totalAmountRupees,
          baseAmount: payment.baseAmount,
          gstRate: payment.gstRate,
          gstAmount: payment.gstAmount,
          amountPaid,
          balanceDue,
          BookingId: booking.id,
          customerName: booking.user.name,
          date: scheduleDate,
          boardingTime: formatIstTime(booking.schedule.startsAt ?? null),
          bookingDate: formatIstDate(booking.createdAt, "date"),
          contact: email,
        }),
      }),

      sendConfirmationEmail({
        recipientEmail: process.env.ADMIN_EMAIL!,
        fromEmail: process.env.NEXT_PUBLIC_BOOKING_EMAIL!,
        emailSubject: "Minar: New Booking Received",
        emailComponent: BookingConfirmationEmailForAdmin({
          scheduleId: booking.scheduleId,
          Name: booking.user.name,
          adultCount: booking.numOfAdults,
          babyCount: booking.numOfBaby,
          childCount: booking.numOfChildren,
          BookingDate: formatIstDate(booking.createdAt, "date"),
          email,
          phone: paymentEntity.contact ?? "",
          BookingId: booking.id,
          packageTitle: packageDetail?.title ?? "",
          scheduleDate,
          totalAmount: totalAmountRupees,
          gstAmount: payment.gstAmount,
          amountPaid,
          balanceDue,
        }),
      }),
    ]);
  } catch (error) {
    console.error(
      "[razorpay:order.paid] confirmation email failed — booking stands",
      error,
    );
  }
}
