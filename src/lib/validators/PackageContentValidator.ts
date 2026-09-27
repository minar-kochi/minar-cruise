import { istMinutesSchema } from "@/lib/datetime";
import { z } from "zod";

/**
 * The per-column rules, named once and shared by the update and create
 * validators below.
 *
 * They were written inline in `PackageDetailsValidator` while it was the only
 * writer of these columns. `PackageCreateValidator` is a second writer of the
 * exact same columns, and two copies of "a title is 3..120 characters" is how
 * the create form and the edit form end up disagreeing about what a package is.
 */
const titleSchema = z
  .string()
  .min(3, { message: "Title should have at least 3 characters" })
  .max(120, { message: "Title cannot exceed 120 characters" });

const descriptionSchema = z
  .string()
  .min(10, { message: "Description should have at least 10 characters" });

/**
 * Rupees in the form, paise in the database. The routers multiply by 100 —
 * submitting paise here would be a 100x pricing error.
 */
const adultPriceSchema = z
  .number({ invalid_type_error: "Adult price must be a number" })
  .min(0, { message: "Adult price cannot be negative" });

const childPriceSchema = z
  .number({ invalid_type_error: "Child price must be a number" })
  .min(0, { message: "Child price cannot be negative" });

/**
 * MINUTES, not hours — the seeded cruises are 120 / 180 / 240. Capping this
 * at 24 would reject every existing package.
 *
 * The upper bound is the database's: `Package_duration_range` in
 * prisma/sql/2026-08-tz/004_contract.sql is `duration > 0 AND duration <= 1440`.
 * The 15-minute floor is stricter than the constraint on purpose — a 1-minute
 * sailing is a typo, not a product — but it must never be LOOSER, or zod would
 * hand Postgres a row it is about to reject with a raw 23514.
 */
export const durationMinutesSchema = z
  .number({ invalid_type_error: "Duration must be a number" })
  .int({ message: "Duration must be a whole number" })
  .min(15, { message: "Duration must be at least 15 minutes" })
  .max(1440, { message: "Duration cannot exceed 24 hours (1440 minutes)" });

export const PackageDetailsValidator = z.object({
  id: z.string().cuid(),
  title: titleSchema,
  description: descriptionSchema,
  adultPrice: adultPriceSchema,
  childPrice: childPriceSchema,
  duration: durationMinutesSchema,
  /**
   * Departure as minutes from IST midnight, straight from a `<input type="time">`.
   *
   * Replaces a `fromTime`/`toTime` pair of `"6:30:AM"` strings. There is no
   * `toTime` any more because there never really was one: the router discarded
   * it and derived the return from `duration`, so an admin could type a return
   * time that contradicted the duration and silently have it ignored.
   */
  startMinutesIst: istMinutesSchema,
});

/**
 * A package's URL segment. Unique in the database (`Package.slug @unique`) and
 * the only handle the public site has on a package: `/package/<slug>`.
 *
 * Restricted to the kebab-case alphabet rather than accepted as free text,
 * because the slug is interpolated into `Seo.canonicalUrl` at create time and
 * into `revalidatePath("/package/<slug>")` on every later edit. A slug with a
 * space or a slash in it would produce a canonical URL that resolves to
 * something else and a revalidate path that busts nothing.
 */
export const packageSlugSchema = z
  .string()
  .min(3, { message: "Slug should have at least 3 characters" })
  .max(120, { message: "Slug cannot exceed 120 characters" })
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message:
      "Slug can only use lowercase letters, numbers and single hyphens, e.g. sunset-cruise",
  });

/**
 * The PACKAGE_CATEGORY enum, mirrored for the wire.
 *
 * Written out rather than derived from `$Enums` so this module stays importable
 * from a client component without pulling `@prisma/client` into the browser
 * bundle. The literal union it produces is assignable to Prisma's
 * `PACKAGE_CATEGORY`, so the router needs no cast — and if the enum ever gains a
 * member, that assignment is where the type-checker will say so.
 */
export const PACKAGE_CATEGORY_VALUES = [
  "BREAKFAST",
  "LUNCH",
  "SUNSET",
  "DINNER",
  "EXCLUSIVE",
  "CUSTOM",
] as const;

/**
 * A brand-new package.
 *
 * Deliberately NOT `PackageDetailsValidator.omit({ id: true }).extend(...)`:
 * create needs three columns the edit form has no business changing (`slug`,
 * `packageCategory`) or does not show (`isVisible`), and an omit/extend chain
 * would silently acquire any field a future edit adds to the details form.
 *
 * Booking rules (`minLeadTimeHours`, `minNewBookingCount`, `isBookableOnline`)
 * are NOT here. They keep their schema defaults — null, null, true, i.e. "follow
 * the site-wide settings" — and are edited afterwards on the package's Settings
 * tab, which is the only screen that can show the inherited numbers beside them.
 */
export const PackageCreateValidator = z.object({
  title: titleSchema,
  slug: packageSlugSchema,
  description: descriptionSchema,
  packageCategory: z.enum(PACKAGE_CATEGORY_VALUES, {
    invalid_type_error: "Pick a package category",
    required_error: "Pick a package category",
  }),
  adultPrice: adultPriceSchema,
  childPrice: childPriceSchema,
  duration: durationMinutesSchema,
  /**
   * Any minute of the IST day, 0..1439 — `istMinutesSchema`, the same rule the
   * edit form uses. 0 is midnight and is LEGAL; it is also falsy, so nothing
   * downstream may test it with `||`.
   */
  startMinutesIst: istMinutesSchema,
  /**
   * Whether the package goes live the moment it is created.
   *
   * The column defaults to true, but the form defaults this to FALSE: a package
   * created here has no images and no amenity bullets yet, and `isVisible` is
   * what puts it in the home carousel, /search and the nav dropdown. Creating it
   * hidden lets the admin finish it on the edit tabs and publish deliberately
   * from the Settings tab.
   */
  isVisible: z.boolean(),
  /**
   * Where the package appears on the home page. These replace a free-text
   * free-text `packageType` column whose exact spelling ("normal" /
   * "special") decided it; that column is dropped.
   */
  showInCarousel: z.boolean(),
  showInSpecialSection: z.boolean(),
});

export const AmenityItemValidator = z.object({
  /** Absent for a newly added row that has not been saved yet. */
  id: z.string().cuid().optional(),
  label: z
    .string()
    .min(2, { message: "Amenity needs at least 2 characters" })
    .max(160, { message: "Amenity cannot exceed 160 characters" }),
  isVisible: z.boolean(),
});

export const UpdateAmenityItemsValidator = z.object({
  packageId: z.string().cuid(),
  /** Array order is the display order — index becomes `AmenityItem.order`. */
  items: z.array(AmenityItemValidator).max(50, {
    message: "That is more amenities than a package can list",
  }),
});

/**
 * Per-package booking rules, edited on the package's Settings tab.
 *
 * `null` on either number means "follow the site-wide default" in
 * /admin/settings/booking. `minNewBookingCount: 0` is the distinct third state:
 * this package has no party-size floor at all (how Sunset runs).
 */
export const PackageSettingsValidator = z.object({
  id: z.string().cuid(),
  minLeadTimeHours: z
    .number({ invalid_type_error: "Lead time must be a number" })
    .min(0, { message: "Lead time cannot be negative" })
    .max(720, { message: "Lead time cannot exceed 720 hours (30 days)" })
    .nullable(),
  minNewBookingCount: z
    .number({ invalid_type_error: "Minimum guests must be a number" })
    .int({ message: "Minimum guests must be a whole number" })
    .min(0, { message: "Minimum guests cannot be negative" })
    .nullable(),
  isBookableOnline: z.boolean(),
  onlyScheduledSailings: z.boolean(),
  showInCarousel: z.boolean(),
  showInSpecialSection: z.boolean(),
  isVisible: z.boolean(),
});

export type TPackageDetailsValidator = z.infer<typeof PackageDetailsValidator>;
export type TPackageCreateValidator = z.infer<typeof PackageCreateValidator>;
export type TPackageSettingsValidator = z.infer<
  typeof PackageSettingsValidator
>;
export type TAmenityItemValidator = z.infer<typeof AmenityItemValidator>;
export type TUpdateAmenityItemsValidator = z.infer<
  typeof UpdateAmenityItemsValidator
>;
