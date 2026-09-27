import { db } from "@/db";
import {
  dayKeyOfDateColumn,
  dayKeyToDateColumn,
  istToday,
} from "@/lib/datetime";
import { deriveScheduleInstants } from "@/lib/helpers/scheduleInstants";
import {
  formatScheduleConflictMessage,
  intervalsOverlap,
  overlapScanFloor,
} from "@/lib/helpers/scheduleOverlap";
import { seatConsumingBookingWhere } from "@/lib/helpers/seatConsumption";
import {
  isPackageStatusExclusive,
  isPrivateSailingPackage,
} from "@/lib/validators/Package";
import { getBookingConfigUncached } from "@/lib/helpers/config/getBookingConfig";
import { getPackageAllImage } from "@/db/data/dto/package";
import { AddPackageImageSchema } from "@/lib/validators/adminAddPackageImageValidator";
import {
  PackageCreateValidator,
  PackageDetailsValidator,
  PackageSettingsValidator,
  UpdateAmenityItemsValidator,
} from "@/lib/validators/PackageContentValidator";
import { CONSTANTS } from "@/constants/data/assets";
import { ErrorLogger } from "@/lib/helpers/PrismaErrorHandler";
import { revalidateAllPackageImageUse } from "@/revalidator/package";
import {
  revalidatePackageContent,
  revalidateSchedules,
} from "@/revalidator/site";
import { AdminProcedure, router } from "@/server/trpc";
import { TRPCError } from "@trpc/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";

/**
 * Package settings, and the one setting that is not only about the package.
 *
 * `isBookableOnline` decides, for a CUSTOM package, whether its sailings are
 * private (see `isPrivateSailingPackage`). That status is STAMPED onto each
 * Schedule row when the sailing is created or edited — it is not re-derived on
 * read — so flipping the switch used to change the package and nothing else. A
 * New Year package prepared with the switch OFF, its Dec 31 sailing scheduled,
 * then switched ON to launch, kept that sailing EXCLUSIVE: no upcoming sailing
 * on the package page, a blocked calendar, and Dec 31 closed for every other
 * package too. So when the privacy of the package changes, its FUTURE sailings
 * move with it, in the same transaction as the package row.
 *
 *  - Only EXCLUSIVE <-> AVAILABLE. BLOCKED rows are closures and carry no
 *    package anyway; MAINTENANCE is left exactly as it is.
 *  - Only `startsAt > now`. A sailing that has already departed is history, and
 *    rewriting it would change what past reports say happened.
 *  - Public -> private is REFUSED while any of those sailings holds a seat. An
 *    EXCLUSIVE sailing is one the public cannot book, and silently turning a
 *    sold sailing into one would strand the people who paid for it — the admin
 *    has to move or cancel them first, knowingly.
 *
 * EXCLUSIVE packages are never sold online, so `isBookableOnline` is forced
 * false for them whatever the form sent (the form also disables the box).
 */
const PackageSettingsProcedure = AdminProcedure.input(
  PackageSettingsValidator,
).mutation(async ({ input }) => {
  const { id, ...settings } = input;
  try {
    const { statusesChanged } = await db.$transaction(async (tx) => {
      /**
       * Lock the package row first. Two admins saving settings at once would
       * otherwise both read the same "before" and both decide to flip (or not
       * flip) the sailings. It also conflicts with the FOR KEY SHARE that
       * inserting a Schedule for this package takes, so a sailing created
       * mid-save cannot slip in with the old status.
       */
      await tx.$queryRaw`SELECT "id" FROM "Package" WHERE "id" = ${id} FOR UPDATE`;

      const before = await tx.package.findUnique({
        where: { id },
        select: { packageCategory: true, isBookableOnline: true },
      });
      if (!before) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Sorry, that package was not found.",
        });
      }

      const isBookableOnline = isPackageStatusExclusive(before.packageCategory)
        ? false
        : settings.isBookableOnline;
      const after = { packageCategory: before.packageCategory, isBookableOnline };

      const wasPrivate = isPrivateSailingPackage(before);
      const isPrivate = isPrivateSailingPackage(after);

      let changed = 0;
      if (wasPrivate !== isPrivate) {
        // One clock for the whole decision: the same `now` picks the sailings
        // and decides which holds are still live on them.
        const now = new Date();
        const from = isPrivate ? "AVAILABLE" : "EXCLUSIVE";
        const to = isPrivate ? "EXCLUSIVE" : "AVAILABLE";

        if (isPrivate) {
          /**
           * Lock the sailings about to go private BEFORE counting their seats.
           * `reserveBookingAndCreateOrder` takes the same FOR UPDATE on a
           * Schedule row before it inserts a RESERVED hold, so a reservation
           * racing this save either committed first (and is counted below) or
           * waits for this commit — and the payment webhook refuses any
           * sailing that is no longer AVAILABLE.
           */
          await tx.$queryRaw`
            SELECT "id" FROM "Schedule"
            WHERE "packageId" = ${id}
              AND "scheduleStatus" = 'AVAILABLE'
              AND "startsAt" > ${now}
            FOR UPDATE`;

          const held = await tx.booking.findMany({
            where: {
              AND: [
                seatConsumingBookingWhere(now),
                {
                  schedule: {
                    packageId: id,
                    scheduleStatus: from,
                    startsAt: { gt: now },
                  },
                },
              ],
            },
            select: { schedule: { select: { day: true } } },
          });
          if (held.length) {
            const days = Array.from(
              new Set(held.map((b) => dayKeyOfDateColumn(b.schedule.day))),
            ).sort();
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `This package can't become enquiry-only while its upcoming sailings have bookings (${days.join(", ")}). Move or cancel those bookings first, or leave "Bookable online" on.`,
            });
          }
        }

        const res = await tx.schedule.updateMany({
          where: {
            packageId: id,
            scheduleStatus: from,
            startsAt: { gt: now },
          },
          data: { scheduleStatus: to },
        });
        changed = res.count;
      }

      await tx.package.update({
        where: { id },
        data: { ...settings, isBookableOnline },
      });

      return { statusesChanged: changed > 0 };
    });

    await revalidatePackageContent();
    // A sailing that changed status changes the calendar and the "next
    // sailing" of this package — and, for EXCLUSIVE, closes that date for
    // every other package too.
    if (statusesChanged) await revalidateSchedules();
    return { success: true };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.error("[admin.packages.updatePackageSettings] failed", {
      id,
      error,
    });
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Failed to update package settings",
    });
  }
});

/**
 * A Prisma error's `P…` code, read STRUCTURALLY rather than by narrowing with
 * `error instanceof PrismaClientKnownRequestError`.
 *
 * The instanceof is not safe to rely on. `@prisma/client` carries its own copy
 * of the runtime, and `@prisma/client/runtime/library` — where that class is
 * exported from — can resolve to a different module instance than the one the
 * thrown error was constructed by; the prototype chains then have nothing in
 * common and the check is simply false. Verified here, not assumed: under the
 * vitest resolver a real duplicate-slug rejection arrives with
 * `constructor.name === "PrismaClientKnownRequestError"` and `code === "P2002"`,
 * and `instanceof` on it is `false`. Every branch behind such a check is dead
 * code in that environment, and the admin gets a bare 500 instead of the
 * sentence the branch was written to give them.
 *
 * `code` is a documented, stable part of Prisma's error contract, so reading it
 * off the object is both simpler and harder to break.
 */
function prismaErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/**
 * A database error from a Package write, turned into something an admin can act
 * on. Returns null when the error is not one of them, so the caller keeps its
 * generic 500 for genuine surprises.
 *
 * The Package twin of `scheduleWriteErrorMessage` in
 * src/lib/helpers/PrismaErrorHandler.ts, and deliberately a separate function
 * rather than another branch inside it: that one's fall-through for an
 * unrecognised 23514 is "The times for this schedule are not valid", which is
 * the wrong sentence to show someone who was creating a package.
 *
 * CHECK violations are matched on the constraint NAME in the message text, not
 * on a code. Prisma has no mapped P-code for SQLSTATE 23514 and surfaces it as a
 * `PrismaClientUnknownRequestError` with NO `.code` at all, so narrowing to
 * `PrismaClientKnownRequestError` first would miss every one of them — which is
 * exactly how a constraint rejection reaches a dashboard as "Something went
 * wrong". The two constraints below are defined in
 * prisma/sql/2026-08-tz/004_contract.sql:20-29.
 *
 * Exported for tests/integration/package-create.test.ts, which provokes the real
 * Postgres errors by writing past zod with a raw Prisma call and asserts on what
 * comes back out of here.
 */
export function packageWriteErrorMessage(error: unknown): string | null {
  const code = prismaErrorCode(error);

  if (code === "P2002") {
    // `Package.slug @unique` is the only unique constraint on the table.
    return "That slug is already used by another package. Pick a different one.";
  }
  if (code === "P2003") {
    return "This package refers to an amenities or food-menu row that no longer exists.";
  }
  if (code === "P2025") {
    return "Sorry, that package was not found.";
  }

  const text = error instanceof Error ? error.message : "";

  if (text.includes("23514") || text.includes("violates check constraint")) {
    if (text.includes("Package_startMinutesIst_range")) {
      return "Departure time must be a time of day between 00:00 and 23:59 IST.";
    }
    if (text.includes("Package_duration_range")) {
      return "Duration must be between 1 and 1440 minutes (24 hours).";
    }
    return "Some of this package's values are outside what the database allows. Please check the times and prices and try again.";
  }

  return null;
}

export const packages = router({
  /**
   * Create a package.
   *
   * There was no create path at all until now: the nine production packages came
   * from `prisma/seed.ts`, so adding a tenth meant editing a seed file and
   * re-running it against production. Hence the three side rows below, which the
   * seed created for each package by hand and which the app cannot do without:
   *
   *  - `Amenities` — the package's bullet list. `updateAmenityItems` writes
   *    through `package.amenitiesId`, so a package created without one could
   *    never be given amenities at all.
   *  - `FoodMenu` — `Package.foodMenuId` is a required, non-nullable FK.
   *  - `Seo` + `PackageSeo` — `/package/[slug]`'s `generateMetadata` reads
   *    `packageMetadata.PackageSeo[0].seo` with NO null guard, so a package
   *    without this pair renders its public page as a 500 rather than merely
   *    missing its meta tags.
   *
   * All of it in ONE transaction: a package that exists with no SEO row is a
   * broken public page, and a half-created package cannot be finished from the
   * dashboard because nothing in the admin UI can add the missing row.
   */
  create: AdminProcedure.input(PackageCreateValidator).mutation(
    async ({ input }) => {
      try {
        const created = await db.$transaction(async (tx) => {
          // Checked here for the MESSAGE, not for correctness. Prisma's default
          // isolation is READ COMMITTED, so two admins submitting the same slug
          // at once can both pass this; `Package.slug @unique` is what actually
          // decides, and the P2002 it raises is translated to the same sentence
          // in the catch below.
          const clash = await tx.package.findUnique({
            where: { slug: input.slug },
            select: { id: true, title: true },
          });
          if (clash) {
            throw new TRPCError({
              code: "CONFLICT",
              message: `The slug "${input.slug}" is already used by "${clash.title}". Pick a different one.`,
            });
          }

          const amenities = await tx.amenities.create({ data: {} });
          const food = await tx.foodMenu.create({
            data: { name: `${input.title} menu` },
          });

          const pkg = await tx.package.create({
            // Written out field by field rather than spread, for the reason
            // documented on `updatePackageDetails` below: TypeScript does not
            // excess-property-check a spread, so `data: { ...input }` would
            // compile happily while Prisma rejected it at runtime — and here it
            // would also try to write `input.slug`'s siblings straight into
            // columns that do not exist.
            data: {
              title: input.title,
              slug: input.slug,
              description: input.description,
              packageCategory: input.packageCategory,
              // The column defaults to true, which is right for every category
              // but EXCLUSIVE: a whole-boat charter is never sold online, and a
              // true here would show "Bookable online" ticked on its Settings
              // tab. Every other category keeps the default.
              isBookableOnline: !isPackageStatusExclusive(input.packageCategory),
              // The form works in rupees; the column is paise. Same conversion
              // `updatePackageDetails` does — a package created here and one
              // edited there must price identically.
              adultPrice: Math.round(input.adultPrice * 100),
              childPrice: Math.round(input.childPrice * 100),
              duration: input.duration,
              // 0 (midnight) is a legal departure and is falsy. Assigned
              // directly — never `input.startMinutesIst || SOMETHING`.
              startMinutesIst: input.startMinutesIst,
              isVisible: input.isVisible,
              showInCarousel: input.showInCarousel,
              showInSpecialSection: input.showInSpecialSection,
              amenitiesId: amenities.id,
              foodMenuId: food.id,
            },
          });

          const seo = await tx.seo.create({
            data: {
              title: input.title,
              description: input.description,
              keywords: [],
              canonicalUrl: `${process.env.NEXT_PUBLIC_DOMAIN}/package/${input.slug}`,
              ogTitle: input.title,
              ogDescription: input.description,
              // A real image replaces this the moment a PROD_THUMBNAIL is
              // attached: `generateMetadata` prefers the thumbnail and only
              // falls back to `seo.ogImage`.
              ogImage: CONSTANTS.DEFAULT.IMAGE_URL,
              structuredData: {
                "@context": "https://schema.org",
                "@type": "TouristAttraction",
                name: input.title,
                description: input.description,
                url: `${process.env.NEXT_PUBLIC_DOMAIN}/package/${input.slug}`,
              },
              metaRobots: input.isVisible ? "index, follow" : "noindex, follow",
            },
          });

          await tx.packageSeo.create({
            data: { seoId: seo.id, packageId: pkg.id },
          });

          return pkg;
        });

        // The new package changes /search, the home carousel and the nav, all of
        // which are prerendered. A tag bust alone would leave them serving the
        // old HTML — see the note at the top of src/revalidator/site.ts.
        await revalidatePackageContent();
        revalidatePath("/admin/cruise-packages");

        return { success: true, id: created.id, slug: created.slug };
      } catch (error) {
        if (error instanceof TRPCError) throw error;

        // Log FIRST, with the input that caused it. `createNewSchedule` learned
        // this the hard way: a CHECK rejection reached the dashboard as
        // "Something went wrong" with nothing at all in the server log.
        console.error("[admin.packages.create] failed", {
          slug: input.slug,
          startMinutesIst: input.startMinutesIst,
          duration: input.duration,
        });
        console.error(error);
        ErrorLogger(error);

        const readable = packageWriteErrorMessage(error);
        if (readable) {
          throw new TRPCError({
            // A duplicate slug that got past the pre-check is the same fact the
            // pre-check reports, so it gets the same code.
            code: prismaErrorCode(error) === "P2002" ? "CONFLICT" : "BAD_REQUEST",
            message: readable,
          });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to create the package",
        });
      }
    },
  ),

  getPackageImage: AdminProcedure.input(
    z.object({
      id: z.string(),
    }),
  ).query(async ({ input: { id } }) => {
    try {
      return await getPackageAllImage(id);
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong",
      });
    }
  }),
  setPackageImage: AdminProcedure.input(
    z.object({
      data: AddPackageImageSchema,
    }),
  ).mutation(async ({ input: { data } }) => {
    try {
      const packageSlug = await db.package.findFirst({
        where: {
          id: data.packageId,
        },
        select: {
          slug: true,
          packageImage: {
            where: {
              imageId: data.imageId,
            },
          },
        },
      });
      if (!packageSlug) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Couldn't find the package.",
        });
      }
      // console.log(packageSlug)
      if (packageSlug?.packageImage.length) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This Image has Already been used for this package",
        });
      }

      await db.packageImage.create({
        data,
      });
      if (
        data.ImageUse === "PROD_FEATURED" ||
        data.ImageUse === "PROD_THUMBNAIL"
      ) {
        await revalidateAllPackageImageUse();
      } else {
        revalidatePath(`/package/${packageSlug.slug}`);
      }

      return { success: true };
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong",
      });
    }
  }),
  removeImage: AdminProcedure.input(
    z.object({
      id: z.string(),
    }),
  ).mutation(async ({ input: { id } }) => {
    try {
      const isImageFound = await db.packageImage.findFirst({
        where: {
          id,
        },
        select: {
          id: true,
          ImageUse: true,
          packageId: true,
          package: {
            select: {
              slug: true,
            },
          },
        },
      });
      if (!isImageFound) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "This Image is not found to be deleted",
        });
      }
      await db.packageImage.delete({
        where: {
          id,
        },
      });

      if (
        isImageFound.ImageUse === "PROD_FEATURED" ||
        isImageFound.ImageUse === "PROD_THUMBNAIL"
      ) {
        // add func to revalidate all the package and home page.
        await revalidateAllPackageImageUse();
      } else {
        revalidatePath(`/package/${isImageFound.package.slug}`);
      }

      return { success: true };
    } catch (error) {
      if (error instanceof TRPCError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong",
      });
    }
  }),

  /** Everything the admin editor needs for one package, in one round trip. */
  getPackageContent: AdminProcedure.input(z.object({ id: z.string() })).query(
    async ({ input: { id } }) => {
      const data = await db.package.findUnique({
        where: { id },
        select: {
          id: true,
          title: true,
          description: true,
          adultPrice: true,
          childPrice: true,
          duration: true,
          startMinutesIst: true,
          slug: true,
          // The Settings tab disables "Bookable online" for EXCLUSIVE.
          packageCategory: true,
          isVisible: true,
          minLeadTimeHours: true,
          minNewBookingCount: true,
          isBookableOnline: true,
          onlyScheduledSailings: true,
          showInCarousel: true,
          showInSpecialSection: true,
          amenitiesId: true,
          amenities: {
            select: {
              id: true,
              items: {
                orderBy: { order: "asc" },
                select: { id: true, label: true, isVisible: true, order: true },
              },
            },
          },
        },
      });
      if (!data) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Package not found",
        });
      }
      // The Settings tab shows "Use default (N)" inline, so it needs the numbers
      // this package would inherit as well as its own overrides.
      const defaults = await getBookingConfigUncached();
      return { ...data, defaults };
    },
  ),

  updatePackageSettings: PackageSettingsProcedure,

  updatePackageDetails: AdminProcedure.input(PackageDetailsValidator).mutation(
    async ({ input }) => {
      const { id, adultPrice, childPrice, startMinutesIst, ...rest } = input;
      try {
        await db.$transaction(async (tx) => {
          await tx.package.update({
            where: { id },
            // Written out field by field rather than spread. TypeScript does
            // NOT apply excess-property checking to spread properties, so
            // `data: { ...rest }` silently carried `fromTime`/`toTime` here
            // long after those columns were dropped — Prisma rejected it at
            // runtime with `Unknown argument 'fromTime'` and the type-checker
            // never saw it. An explicit literal is checked.
            data: {
              title: rest.title,
              description: rest.description,
              duration: rest.duration,
              startMinutesIst,
              // The form works in rupees; the column is paise.
              adultPrice: Math.round(adultPrice * 100),
              childPrice: Math.round(childPrice * 100),
            },
          });

          // Schedules that inherit this package's times used to follow an edit
          // automatically, because the departure was recomputed from the
          // package at every read. Now that `startsAt` is stored, an edit would
          // silently leave them on the old time — so propagate explicitly.
          //
          // FUTURE schedules only: a sailing that has already departed keeps
          // the time it actually departed at. Overridden schedules are left
          // alone by definition — the admin set those times deliberately.
          const affected = await tx.schedule.findMany({
            where: {
              packageId: id,
              isTimeOverridden: false,
              day: { gte: dayKeyToDateColumn(istToday()) },
            },
            select: { id: true, day: true },
          });

          const planned = affected.map((s) => ({
            id: s.id,
            day: s.day,
            instants: deriveScheduleInstants({
              day: s.day,
              packageStartMinutesIst: startMinutesIst,
              packageDurationMinutes: rest.duration,
            }),
          }));

          /**
           * Check the whole re-derive for clashes BEFORE writing any of it.
           *
           * Moving a package's departure moves every future schedule that
           * inherits it — often hundreds of rows at once. Writing them blind can
           * therefore create overlaps wholesale: shifting BREAKFAST from 09:00 to
           * 11:00 walks every future breakfast into that day's lunch. The single
           * admin action that most needs an overlap check was the one action
           * that had none.
           *
           * Done as ONE query for the entire batch rather than a check inside
           * the loop. A per-row `findOverlappingSchedule` would issue a query per
           * schedule inside an already-long transaction, which would make a
           * common admin action slow and prone to timing out — and a partial
           * failure halfway through would leave the calendar in a mixture of old
           * and new times, which is worse than either.
           *
           * Rows being moved are excluded from the candidate set: they are all
           * shifting together, so an old position colliding with a new one is
           * not a real conflict. Collisions BETWEEN two moved rows are also
           * impossible here, since they all inherit the same package time and
           * therefore differ only by day.
           */
          const windows = planned.filter(
            (p): p is typeof p & { instants: { startsAt: Date; endsAt: Date } } =>
              p.instants.startsAt !== null && p.instants.endsAt !== null,
          );

          if (windows.length > 0) {
            const earliest = new Date(
              Math.min(...windows.map((w) => w.instants.startsAt.getTime())),
            );
            const latest = new Date(
              Math.max(...windows.map((w) => w.instants.endsAt.getTime())),
            );

            const candidates = await tx.schedule.findMany({
              where: {
                id: { notIn: windows.map((w) => w.id) },
                scheduleStatus: { not: "BLOCKED" },
                // Same index-friendly bound `findOverlappingSchedule` uses: no
                // sailing is longer than MAX_SAILING_MS, so anything departing
                // before this floor has provably already returned.
                startsAt: { gte: overlapScanFloor(earliest), lt: latest },
                endsAt: { gt: earliest },
              },
              select: {
                id: true,
                day: true,
                startsAt: true,
                endsAt: true,
                // The conflict message distinguishes a clashing SAILING from a
                // closure, and needs the status to do it.
                scheduleStatus: true,
                Package: { select: { title: true } },
              },
              orderBy: [{ startsAt: "asc" }, { id: "asc" }],
            });

            const clashes = windows.flatMap((w) =>
              candidates
                .filter(
                  (c) =>
                    c.startsAt &&
                    c.endsAt &&
                    intervalsOverlap(w.instants, {
                      startsAt: c.startsAt,
                      endsAt: c.endsAt,
                    }),
                )
                .map((c) => ({ moved: w, clashesWith: c })),
            );

            if (clashes.length > 0) {
              const first = clashes[0].clashesWith;
              // Refuse the WHOLE edit. A partial application would be the worst
              // outcome: some sailings moved, some not, and no record of which.
              throw new TRPCError({
                code: "CONFLICT",
                message:
                  `This change would move ${windows.length} future ${
                    windows.length === 1 ? "schedule" : "schedules"
                  } and create ${clashes.length} ${
                    clashes.length === 1 ? "clash" : "clashes"
                  }. ` +
                  formatScheduleConflictMessage(first) +
                  ` Nothing has been changed.`,
              });
            }
          }

          for (const p of planned) {
            await tx.schedule.update({
              where: { id: p.id },
              data: {
                startsAt: p.instants.startsAt,
                endsAt: p.instants.endsAt,
              },
            });
          }
        });

        await revalidatePackageContent();
        return { success: true };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error(error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to update package details",
        });
      }
    },
  ),

  /**
   * Replaces a package's amenity list wholesale. The submitted array order is
   * the display order.
   *
   * Rows absent from the payload are deleted, which is what makes "remove" work
   * — but it also means a stale client could wipe items added elsewhere since
   * it loaded. Acceptable here: this is a single-admin dashboard and the editor
   * refetches after every save.
   */
  updateAmenityItems: AdminProcedure.input(
    UpdateAmenityItemsValidator,
  ).mutation(async ({ input: { packageId, items } }) => {
    try {
      const pkg = await db.package.findUnique({
        where: { id: packageId },
        select: { amenitiesId: true },
      });
      if (!pkg) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Package not found",
        });
      }

      const keptIds = items
        .map((item) => item.id)
        .filter((id): id is string => Boolean(id));

      await db.$transaction(async (tx) => {
        await tx.amenityItem.deleteMany({
          where: {
            amenitiesId: pkg.amenitiesId,
            ...(keptIds.length ? { id: { notIn: keptIds } } : {}),
          },
        });

        // Indexed loop rather than .entries(): this tsconfig targets below
        // ES2015, so iterating an ArrayIterator needs downlevelIteration.
        for (let index = 0; index < items.length; index++) {
          const item = items[index];
          if (item.id) {
            // `updateMany` scoped to this package's amenities, not `update` by
            // id alone: `item.id` is client-supplied and validated only as a
            // cuid, so an id belonging to another package's list would
            // otherwise be rewritten here. Matches the `deleteMany` above. A
            // stale id now matches nothing instead of hitting the wrong row.
            await tx.amenityItem.updateMany({
              where: { id: item.id, amenitiesId: pkg.amenitiesId },
              data: {
                label: item.label,
                isVisible: item.isVisible,
                order: index,
              },
            });
          } else {
            await tx.amenityItem.create({
              data: {
                amenitiesId: pkg.amenitiesId,
                label: item.label,
                isVisible: item.isVisible,
                order: index,
              },
            });
          }
        }
      });

      await revalidatePackageContent();
      return { success: true };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      console.error(error);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to update amenities",
      });
    }
  }),
});
