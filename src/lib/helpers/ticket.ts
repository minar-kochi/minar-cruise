import { dayKeyOfDateColumn, formatIstTime } from "@/lib/datetime";
import { TicketData } from "@/components/admin/dashboard/ticket/cruise-ticket";
import { TGetUserBookingDetails } from "@/db/data/dto/booking";
import { GST_SAC_CODE, MINAR_GSTIN } from "@/lib/helpers/gst";

export function createBookingData({
  data,
  gstin,
  sacCode,
}: {
  data: TGetUserBookingDetails;
  gstin?: string;
  sacCode?: string;
}): TicketData | null {
  /**
   * Seats are reserved BEFORE the Razorpay order now, so a booking legitimately
   * exists in RESERVED state with no Payments row at all — and /success starts
   * polling the moment that row appears, not the moment it is paid for.
   * Defaulting the money fields would hand that customer a fully-formed
   * boarding pass quoting a zero fare, so refuse to build one instead: a ticket
   * only means anything once the payment behind it exists.
   */
  const payment = data?.payment;
  if (!payment) return null;

  const storedGstAmount = payment.gstAmount;

  const gst =
    storedGstAmount > 0
      ? {
          baseAmount: payment.baseAmount,
          gstRate: payment.gstRate,
          gstAmount: payment.gstAmount,
        }
      : { baseAmount: 0, gstRate: 0, gstAmount: 0 };

  /**
   * `advancePaid` means "amount actually collected" — that is how the admin
   * offline form fills it (booking.ts createNewOfflineBooking) and how the
   * booking-link webhook path fills it. The public online flow leaves it at 0
   * because the customer always pays in full, so a zero here reads as "nothing
   * outstanding" and every pre-existing booking keeps rendering exactly as it
   * did before this field existed.
   */
  const totalFare = payment.totalAmount;
  const collected = payment.advancePaid;
  const amountPaid = collected > 0 ? collected : totalFare;
  const balanceDue = Math.max(0, totalFare - amountPaid);

  const details: TicketData = {
    bookingId: data?.id ?? "",
    bookingDate: data?.createdAt.toString() ?? "",
    bookingMode: payment.modeOfPayment,
    bookingPackage: data?.schedule.Package?.packageCategory ?? "",
    charges: {
      additionalCharges: 0,
      passengerCharges: {
        adult: data?.schedule.Package?.adultPrice ?? 720,
        children: data?.schedule.Package?.childPrice ?? 480,
        infant: 0,
      },
      totalFare,
      amountPaid,
      balanceDue,
      vehicleCharges: 0,
      baseAmount: gst.baseAmount,
      gstRate: gst.gstRate,
      gstAmount: gst.gstAmount,
    },
    supplierGSTIN: payment.gstin ?? gstin ?? MINAR_GSTIN,
    sacCode: payment.sacCode ?? sacCode ?? GST_SAC_CODE,
    contactNum: data?.user.contact ?? "",
    boardingTime: formatIstTime(data?.schedule.startsAt ?? null),
    reportingTime: formatIstTime(data?.schedule.startsAt ?? null),
    // An IST day key ("2026-12-31"), which is what cruise-ticket.tsx parses
    // with `parseIstDayKey`. `Date#toString()` produced "Thu Dec 31 2026 …",
    // which that parser rejects — so the boarding pass never showed a date.
    // `schedule.day` is a `@db.Date`: read its UTC fields, never convert it.
    departureDate: data ? dayKeyOfDateColumn(data.schedule.day) : "",
    departureTime: formatIstTime(data?.schedule.startsAt ?? null),
    emailId: data?.user.email ?? "",
    passengerDetails: [
      {
        firstName: data?.user.name ?? "",
        age: "",
        lastName: "",
        seatNo: "",
        status: "Confirmed",
      },
    ],
    passengers: {
      adult: data?.numOfAdults ?? 0,
      child: data?.numOfChildren ?? 0,
      // Was `numOfChildren`, so every ticket printed the children as infants
      // too, and a booking with a baby and no children printed no infant at all.
      infant: data?.numOfBaby ?? 0,
    },
  };

  return details;
}
