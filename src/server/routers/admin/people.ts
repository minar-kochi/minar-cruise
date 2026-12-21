import { db } from "@/db";
import {
  filterPeople,
  getPeople,
  getPerson,
  invalidatePeople,
  listPeople,
  peoplePackages,
  PEOPLE_SEGMENTS,
  PEOPLE_SORTS,
  type TPeopleFilters,
} from "@/db/data/dto/people";
import { AdminProcedure, router } from "@/server/trpc";
import { $Enums } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

/** "Add everyone matching" stops here, so one click cannot flood the queue. */
export const CALL_LIST_BULK_MAX = 300;

const filtersSchema = z.object({
  q: z.string().max(100).nullish(),
  segment: z.enum(PEOPLE_SEGMENTS).default("ALL"),
  activeWithinDays: z.number().int().min(1).max(3650).nullish(),
  inactiveForDays: z.number().int().min(1).max(3650).nullish(),
  lastSailed: z.enum(["WITHIN_6M", "6_TO_12M", "OVER_1Y"]).nullish(),
  categories: z.array(z.nativeEnum($Enums.PACKAGE_CATEGORY)).max(6).nullish(),
  packageIds: z.array(z.string().min(1)).max(50).nullish(),
  group: z.enum(["COUPLE", "FAMILY", "GROUP"]).nullish(),
  sailMonth: z.number().int().min(1).max(12).nullish(),
  callableOnly: z.boolean().default(false),
  hideOnCallList: z.boolean().default(false),
}) satisfies z.ZodType<TPeopleFilters, z.ZodTypeDef, unknown>;

export const people = router({
  list: AdminProcedure.input(
    z.object({
      filters: filtersSchema,
      sort: z.enum(PEOPLE_SORTS).default("RECENT"),
      cursor: z.number().int().min(0).nullish(),
      limit: z.number().int().min(1).max(100).default(25),
    }),
  ).query(({ input }) =>
    listPeople({
      filters: input.filters,
      sort: input.sort,
      cursor: input.cursor,
      limit: input.limit,
    }),
  ),

  /** Options for the Package filter: every package booked, with head counts. */
  packages: AdminProcedure.query(() => peoplePackages()),

  get: AdminProcedure.input(z.object({ key: z.string().min(1) })).query(
    async ({ input }) => {
      const found = await getPerson(input.key);
      if (!found) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That person's records have changed. Search for them again.",
        });
      }
      return found;
    },
  ),

  /**
   * Put people in the Leads queue. Either the listed people (`keys`) or
   * everyone matching `filters`, up to CALL_LIST_BULK_MAX.
   *
   * Anyone already being worked — an open call-list entry, or an abandoned
   * checkout still in the queue — is skipped, so adding twice never makes two
   * people ring the same customer.
   */
  addToCallList: AdminProcedure.input(
    z
      .object({
        keys: z.array(z.string().min(1)).max(CALL_LIST_BULK_MAX).nullish(),
        filters: filtersSchema.nullish(),
        reason: z.string().trim().max(200).nullish(),
      })
      .refine((v) => (v.keys?.length ?? 0) > 0 || v.filters, {
        message: "Pick at least one person.",
      }),
  ).mutation(async ({ input, ctx }) => {
    const everyone = await getPeople();
    const chosen = input.keys?.length
      ? everyone.filter((p) => input.keys!.includes(p.key))
      : filterPeople(everyone, input.filters!).rows;

    if (!input.keys?.length && chosen.length > CALL_LIST_BULK_MAX) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `That matches ${chosen.length} people. Narrow the filters to ${CALL_LIST_BULK_MAX} or fewer so the call list stays workable.`,
      });
    }

    // The person set is cached for up to 30s, so re-read open entries from the
    // database: two admins adding the same list must not both succeed.
    const open = await db.callListEntry.findMany({
      where: {
        userId: { in: chosen.flatMap((p) => p.userIds) },
        OR: [{ leadStatus: null }, { leadStatus: { in: ["UNREACHABLE", "CONTACTED"] } }],
      },
      select: { userId: true },
    });
    const openUsers = new Set(open.map((e) => e.userId));
    const toAdd = chosen.filter(
      (p) => !p.onCallList && !p.userIds.some((id) => openUsers.has(id)),
    );
    if (toAdd.length > 0) {
      await db.callListEntry.createMany({
        data: toAdd.map((p) => ({
          userId: p.key,
          source: p.trips > 0 || p.nextSailAt ? "PAST_CUSTOMER" : "DROPPED_OUT",
          reason: input.reason || null,
          createdBy: ctx.AdminUser?.id ?? null,
        })),
      });
      invalidatePeople();
    }
    return { added: toAdd.length, skipped: chosen.length - toAdd.length };
  }),
});
