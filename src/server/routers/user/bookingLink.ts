import { db } from "@/db";
import { getBookingLinkByToken } from "@/db/data/dto/bookingLink";
import { totalBookedSeats } from "@/db/data/dto/booking";
import { isBookingLinkExpired } from "@/lib/helpers/bookingLink/expiry";
import { getBookingConfig } from "@/lib/helpers/config/getBookingConfig";
import {
  computeBookingLinkQuote,
  MIN_ORDER_PAISE,
} from "@/lib/helpers/bookingLink/quote";
import { verifyRecaptcha } from "@/lib/helpers/recaptcha";
import { resolveSailingForBooking } from "@/lib/helpers/resolveSailingForBooking";
import {
  bookingLinkCheckoutSchema,
  bookingLinkTokenSchema,
} from "@/lib/validators/bookingLink";
import { publicProcedure, router } from "@/server/trpc";
import { TRPCError } from "@trpc/server";
import { dayKeyOfDateColumn } from "@/lib/datetime";
import { reserveBookingAndCreateOrder } from "./reserveBookingAndCreateOrder";

/**
 * Reject a link that is no longer usable, with a message the customer can act
 * on. Called both when the page loads and again immediately before creating the
 * order, because the page's data is stale by the time they press pay.
 */
function assertLinkUsable(link: {
  status: string;
  expiresAt: Date;
  bookingId: string | null;
}) {
  if (link.status === "CANCELLED") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "This booking link has been cancelled. Please contact us for a new one.",
    });
  }
  if (link.status === "PAID" || link.bookingId) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "This booking has already been paid for.",
    });
  }
  if (link.status === "EXPIRED" || isBookingLinkExpired(link.expiresAt)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "This booking link has expired. Please contact us for a new one.",
    });
  }
}

export const bookingLink = router({
  /**
   * Everything the /book/[token] page renders — and nothing more. The link is
   * a public URL, so this deliberately omits the admin note, who created it,
   * and the internal ids.
   */
  getByToken: publicProcedure
    .input(bookingLinkTokenSchema)
    .query(async ({ input: { token } }) => {
      const link = await getBookingLinkByToken(token);

      if (!link) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "This booking link is not valid.",
        });
      }

      assertLinkUsable(link);

      const seatsBooked = link.scheduleId
        ? await totalBookedSeats(link.scheduleId)
        : 0;

      return {
        token: link.token,
        scheduleDay: link.scheduleDay,
        // The departure frozen at generation time. The checkout page renders
        // this, not the live package, so an admin editing the package cannot
        // change what an already-sent link says.
        scheduleStartsAt: link.scheduleStartsAt,
        scheduleEndsAt: link.scheduleEndsAt,
        paymentType: link.paymentType,
        advancePercent: link.advancePercent,
        adultPricePaise: link.adultPricePaise,
        childPricePaise: link.childPricePaise,
        gstRate: link.gstRate,
        expiresAt: link.expiresAt,
        /** -1 means the count could not be read; treat as unknown, not full. */
        seatsLeft:
          seatsBooked < 0
            ? null
            : Math.max(0, (await getBookingConfig()).maxBoatSeat - seatsBooked),
        package: {
          title: link.Package.title,
          description: link.Package.description,
          duration: link.Package.duration,
          amenities:
            link.Package.amenities?.items.map((item) => item.label) ?? [],
          imageUrl: link.Package.packageImage[0]?.image.url ?? null,
          imageAlt:
            link.Package.packageImage[0]?.image.alt ?? link.Package.title,
        },
        prefill: {
          name: link.prefillName ?? "",
          email: link.prefillEmail ?? "",
          phone: link.prefillPhone ?? "",
          adultCount: link.prefillAdultCount,
          childCount: link.prefillChildCount,
          babyCount: link.prefillBabyCount,
        },
      };
    }),

  createOrder: publicProcedure
    .input(bookingLinkCheckoutSchema)
    .mutation(async ({ input }) => {
      await verifyRecaptcha(input.recaptchaToken);

      // Re-read: the page's copy is stale by the time the customer presses pay.
      const link = await db.bookingLink.findUnique({
        where: { token: input.token },
      });

      if (!link) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "This booking link is not valid.",
        });
      }
      assertLinkUsable(link);

      const quote = computeBookingLinkQuote({
        adultPricePaise: link.adultPricePaise,
        childPricePaise: link.childPricePaise,
        gstRate: link.gstRate,
        adultCount: input.numOfAdults,
        childCount: input.numOfChildren,
        paymentType: link.paymentType,
        advancePercent: link.advancePercent,
      });

      if (quote.payableNowPaise < MIN_ORDER_PAISE) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Please select at least one guest to continue.",
        });
      }

      /**
       * Resolve the schedule NOW rather than trusting link.scheduleId — one may
       * have been created, edited or deleted since the link was generated,
       * whether by an admin or by another customer's schedule.create order.
       */
      // `dayKeyOfDateColumn`, not a formatter: this value selects the sailing
      // the customer pays for. See the note in admin/bookingLink.ts.
      const resolved = await resolveSailingForBooking({
        packageId: link.packageId,
        scheduleId: link.scheduleId ?? undefined,
        selectedScheduleDate: dayKeyOfDateColumn(link.scheduleDay),
        // The sale was agreed when the link was issued. Hiding the package
        // afterwards removes it from the public site; it must not strand a
        // customer holding a link that has not expired yet.
        allowHidden: true,
      });

      const sharedInput = {
        name: input.name,
        email: input.email,
        phone: input.phone,
        numOfAdults: input.numOfAdults,
        numOfChildren: input.numOfChildren,
        numOfBaby: input.numOfBaby,
        packageId: link.packageId,
        packageCategory: resolved.packageIdExists.packageCategory,
        selectedScheduleDate: dayKeyOfDateColumn(link.scheduleDay),
        scheduleId: resolved.schedule?.id,
        token: input.recaptchaToken ?? null,
      };

      // One call for both deciders. `skipMinimumCountCheck` is harmless on the
      // existing-schedule branch — the party-size floor only gates OPENING a
      // new sailing — so the branch that existed purely to pass it is gone.
      const order = await reserveBookingAndCreateOrder({
        input: sharedInput,
        resolved,
        pricingOverride: { amountPaise: quote.payableNowPaise },
        skipMinimumCountCheck: link.allowBelowMinimum,
      });

      /**
       * Persist what the customer was actually quoted. The webhook prefers
       * these figures over recomputing, so the booking is recorded against the
       * number they saw on screen.
       *
       * `reservedBookingId` is also the ONLY route the order.paid webhook has
       * back to this link — `confirmPaidBooking` finds it by that column. It
       * deliberately is NOT `bookingId`: that one means "settled", is written
       * once by the webhook, and is what `assertLinkUsable` refuses on.
       *
       * These four facts (order id, quote, counts, reservation) are written in
       * one statement because they describe ONE attempt and must never
       * disagree. A customer who abandons this attempt and comes back gets a
       * second `createOrder`, which overwrites all of them together — see the
       * note on superseded attempts in the tests.
       */
      await db.bookingLink.update({
        where: { id: link.id },
        data: {
          razorpayOrderId: order.order.id,
          quotedTotalPaise: quote.fullTotalPaise,
          payableNowPaise: quote.payableNowPaise,
          orderAdultCount: input.numOfAdults,
          orderChildCount: input.numOfChildren,
          orderBabyCount: input.numOfBaby,
          orderName: input.name,
          orderEmail: input.email,
          orderPhone: input.phone,
          reservedBookingId: order.bookingId,
        },
      });

      return {
        order: order.order,
        bookingId: order.bookingId,
        quote,
        keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEYID,
      };
    }),
});
