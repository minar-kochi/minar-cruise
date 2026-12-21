import { db } from "@/db";
import { invalidatePeople } from "@/db/data/dto/people";
import {
  countLeads,
  LEAD_FILTERS,
  LEAD_KINDS,
  listLeads,
} from "@/db/data/dto/leads";
import { AdminProcedure, router } from "@/server/trpc";
import { $Enums } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

/** Long enough for a call summary, short enough to stay a note. */
export const LEAD_NOTE_MAX = 1000;

/** A call-back further out than this is a forgotten lead, not a plan. */
export const CALL_BACK_MAX_DAYS = 60;

export const leads = router({
  list: AdminProcedure.input(
    z.object({
      cursor: z.string().nullish(),
      limit: z.number().min(1).max(100).nullish(),
      filter: z.enum(LEAD_FILTERS).default("TO_CALL"),
      kind: z.enum(LEAD_KINDS).default("ALL"),
    }),
  ).query(({ input }) =>
    listLeads({
      cursor: input.cursor,
      limit: input.limit,
      filter: input.filter,
      kind: input.kind,
    }),
  ),

  counts: AdminProcedure.input(
    z.object({ kind: z.enum(LEAD_KINDS).default("ALL") }).default({}),
  ).query(({ input }) => countLeads(input.kind)),

  /**
   * Log the outcome of a call.
   *
   * "No answer" and "spoke, call back" MUST say when to call again: a lead that
   * does not pick up is never dropped by the system, it comes back to the call
   * queue at that time. Only a person ends a lead — booked, not interested, or
   * gave up. `status: null` puts it back as never called (to undo a mistake).
   *
   * Every logged outcome counts as a call; the undo does not.
   *
   * Only an unpaid booking is a lead, so a confirmed (or admin-hold) booking is
   * refused rather than quietly given a follow-up nothing displays.
   */
  update: AdminProcedure.input(
    z
      .object({
        /** A Booking id for CHECKOUT, a CallListEntry id for CALL_LIST. */
        bookingId: z.string().min(1),
        kind: z.enum(["CHECKOUT", "CALL_LIST"]).default("CHECKOUT"),
        status: z.nativeEnum($Enums.LEAD_STATUS).nullable(),
        followUpAt: z.date().nullable().default(null),
        note: z
          .string()
          .trim()
          .max(LEAD_NOTE_MAX, `Keep the note under ${LEAD_NOTE_MAX} characters.`)
          .nullable(),
      })
      .superRefine((v, ctx) => {
        const needsCallBack = v.status === "UNREACHABLE" || v.status === "CONTACTED";
        if (needsCallBack && !v.followUpAt) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["followUpAt"],
            message: "Pick when to call them again.",
          });
        }
        if (needsCallBack && v.followUpAt) {
          const ms = v.followUpAt.getTime() - Date.now();
          // A minute of slack for "in 1 hour" picked a moment ago.
          if (ms < -60_000) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["followUpAt"],
              message: "The call-back time has already passed.",
            });
          } else if (ms > CALL_BACK_MAX_DAYS * 86_400_000) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["followUpAt"],
              message: `Pick a time within ${CALL_BACK_MAX_DAYS} days.`,
            });
          }
        }
      }),
  ).mutation(async ({ input }) => {
    const needsCallBack =
      input.status === "UNREACHABLE" || input.status === "CONTACTED";
    const data = {
      leadStatus: input.status,
      leadNote: input.note || null,
      leadUpdatedAt: new Date(),
      followUpAt: needsCallBack ? input.followUpAt : null,
      ...(input.status !== null ? { callAttempts: { increment: 1 } } : {}),
    };
    const select = {
      id: true,
      leadStatus: true,
      leadNote: true,
      leadUpdatedAt: true,
      followUpAt: true,
      callAttempts: true,
    } as const;

    if (input.kind === "CALL_LIST") {
      const entry = await db.callListEntry.findUnique({
        where: { id: input.bookingId },
        select: { id: true },
      });
      if (!entry) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Could not find that person on the call list.",
        });
      }
      const saved = await db.callListEntry.update({ where: { id: input.bookingId }, data, select });
      // Closing or reopening a lead changes "on the call list" in Customers.
      invalidatePeople();
      return saved;
    }

    const booking = await db.booking.findUnique({
      where: { id: input.bookingId },
      select: { status: true },
    });
    if (!booking) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Could not find that checkout.",
      });
    }
    if (booking.status !== "RESERVED" && booking.status !== "EXPIRED") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "This booking was paid, so it is not a lead any more.",
      });
    }
    const saved = await db.booking.update({ where: { id: input.bookingId }, data, select });
    invalidatePeople();
    return saved;
  }),
});
