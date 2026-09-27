"use client";

import { trpc } from "@/app/_trpc/client";
import CruiseTicket from "@/components/admin/dashboard/ticket/cruise-ticket";
import CruiseTicketLoadingSkelton from "@/components/admin/dashboard/ticket/cruise-ticket-loading-skelton";
import { useRef } from "react";
import BookingError from "@/components/admin/dashboard/ticket/error";
import { X } from "lucide-react";

interface ISearchParams {
  searchParams: {
    email: string;
    time: string;
    contact?: string;
    b_id?: string;
  };
}

/**
 * How long to keep asking for the booking before giving up.
 *
 * The customer arrives here the instant Razorpay's `handler` fires, but the
 * booking is written by the WEBHOOK, which is a separate request from Razorpay's
 * servers running two database transactions and two SMTP sends. Seconds, not
 * milliseconds — and longer under retry.
 *
 * This used to poll twice, one second apart, and then show "No booking record
 * was found matching the specified booking ID" to a customer whose payment had
 * just succeeded. The booking almost always landed moments later.
 *
 * Backs off rather than hammering: most bookings resolve on the first or second
 * try, and the long tail is what the later attempts are for.
 */
const POLL_SCHEDULE_MS = [
  700, 800, 1000, 1200, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 8000,
] as const;

export default function SuccessPage(params: ISearchParams) {
  const retryRef = useRef(0);

  const { data, isLoading, isError } = trpc.user.getUserBookingDetails.useQuery(
    {
      bookingId: params.searchParams.b_id ?? "",
    },
    {
      // A booking that is not there YET is not an error — retrying the query
      // itself matters as much as the interval, because a miss can surface
      // either way depending on how the procedure answers.
      retry: false,
      refetchInterval({ state }) {
        /**
         * Poll until the booking is CONFIRMED, not merely until a row exists.
         *
         * The row is written as a RESERVED hold before the customer is sent to
         * Razorpay, so `state.data` is truthy almost immediately and stopping
         * there would show the ticket for a payment that has not landed yet.
         * The webhook is what flips it to CONFIRMED.
         */
        if (state.data?.status === "CONFIRMED") return false;
        const next = POLL_SCHEDULE_MS[retryRef.current];
        if (next === undefined) return false;
        retryRef.current++;
        return next;
      },
    },
  );

  const isConfirmed = data?.status === "CONFIRMED";
  const stillWaiting =
    !isConfirmed && retryRef.current < POLL_SCHEDULE_MS.length;

  // Keep the skeleton up for the whole polling window rather than flashing an
  // error at someone who has just paid.
  if (isLoading || stillWaiting) {
    return <CruiseTicketLoadingSkelton />;
  }

  if (isError) {
    /**
     * Reached only after the whole polling window has elapsed, so the customer
     * has genuinely paid and the booking genuinely is not there yet.
     *
     * The wording matters: the old copy ("Make sure you have entered correct
     * booking ID") blamed a customer who typed nothing — they were redirected
     * here — and said nothing about their money. Their payment succeeded and
     * the reference below is what support needs to find it.
     */
    return (
      <div className="min-h-screen">
        <div className="py-10 border w-fit mx-auto px-10 mt-4 rounded-md bg-primary/20">
          <h1 className="text-destructive text-xl font-bold w-fit mx-auto flex">
            <X className="w-8 h-8 rounded-full border-2 mx-2" />
            We&apos;re still confirming your booking
          </h1>
          <p className="text-sm w-fit mx-auto mt-2 text-center max-w-md">
            Your payment went through, but the confirmation is taking longer than
            usual to appear. It normally arrives within a minute — please refresh
            this page shortly.
          </p>
          <p className="text-sm w-fit mx-auto mt-2 text-center">
            If it still isn&apos;t here, contact us with this reference and we
            will sort it out:
          </p>
          <p className="text-sm font-mono font-bold w-fit mx-auto mt-1">
            {params.searchParams.b_id ?? "unknown"}
          </p>
        </div>
      </div>
    );
  }

  if (data) {
    return <CruiseTicket data={data} />;
  }

  return <BookingError BookingId={params.searchParams.b_id} />;
}
