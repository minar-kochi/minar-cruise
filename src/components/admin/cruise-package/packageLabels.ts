// Display helpers shared by the package screens. No "use client": the server
// list page imports these too, so nothing here may touch a hook or the browser.
import type { Tone } from "@/components/admin/ui";
import { formatIstMinutesRange, istMinutesToInput } from "@/lib/datetime";
import type { PACKAGE_CATEGORY_VALUES } from "@/lib/validators/PackageContentValidator";

export type PackageCategory = (typeof PACKAGE_CATEGORY_VALUES)[number];

export const CATEGORY_LABELS: Record<PackageCategory, string> = {
  BREAKFAST: "Breakfast",
  LUNCH: "Lunch",
  SUNSET: "Sunset",
  DINNER: "Dinner",
  EXCLUSIVE: "Exclusive",
  CUSTOM: "Custom / special event",
};

/** Short form for tight spots (table cells, badges). */
export const CATEGORY_SHORT_LABELS: Record<PackageCategory, string> = {
  ...CATEGORY_LABELS,
  CUSTOM: "Custom",
};

/**
 * What each image role actually drives on the public site, so the operator
 * picks by consequence rather than by name.
 */
export const IMAGE_USE_META = {
  PROD_FEATURED: {
    label: "Featured",
    tone: "brand",
    description:
      "The photo on this package's cards: the home carousel, search and other lists.",
  },
  PROD_THUMBNAIL: {
    label: "Thumbnail",
    tone: "info",
    description:
      "The preview image when someone shares the package page, for example on WhatsApp.",
  },
  COMMON: {
    label: "Common",
    tone: "neutral",
    description: "An extra photo that can appear on the package page itself.",
  },
} as const satisfies Record<
  "PROD_FEATURED" | "PROD_THUMBNAIL" | "COMMON",
  { label: string; tone: Tone; description: string }
>;

export type ImageUse = keyof typeof IMAGE_USE_META;

/** 90 -> "1 h 30 min", 120 -> "2 h", 45 -> "45 min". */
export function formatDuration(minutes: number) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/**
 * Help line under the Duration field: when the boat is back, which is the
 * number the operator actually has in mind. Null while either field is blank.
 */
export function returnTimeHelp(
  startMinutesIst: number | null | undefined,
  duration: number | null | undefined,
) {
  if (
    startMinutesIst == null ||
    duration == null ||
    !Number.isFinite(startMinutesIst) ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return null;
  }
  const end = startMinutesIst + duration;
  const nextDay = end >= 24 * 60 ? " the next day" : "";
  return `${formatDuration(duration)}. Returns at ${istMinutesToInput(end)} IST${nextDay}.`;
}

/**
 * What each category means for the operator, for the create form's picker.
 * Only EXCLUSIVE changes behaviour (never sold online); the rest are labels
 * that group packages on the site.
 */
export const CATEGORY_DESCRIPTIONS: Record<PackageCategory, string> = {
  BREAKFAST: "Morning cruise with breakfast.",
  LUNCH: "Midday cruise with lunch.",
  SUNSET: "Evening cruise timed for the sunset.",
  DINNER: "Night cruise with dinner.",
  EXCLUSIVE: "Private whole-boat charter. Never sold online.",
  CUSTOM: "One-off events, such as a New Year's Eve cruise.",
};

/** The lengths most packages use, offered as one-tap choices next to the minutes field. */
export const DURATION_PRESETS = [60, 90, 120, 150, 180, 240] as const;

/** 1499 -> "₹1,499", 1499.5 -> "₹1,499.50". Rupees in, as the forms hold them. */
export function formatRupees(rupees: number) {
  if (!Number.isFinite(rupees)) return "₹0";
  const whole = Number.isInteger(rupees);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(rupees);
}

/**
 * "9:00 AM – 11:00 AM", with "(+1)" when the boat returns after midnight: the
 * same string the public site prints for a package. Null while either value is
 * missing or invalid.
 */
export function sailingTimeRange(
  startMinutesIst: number | null | undefined,
  duration: number | null | undefined,
) {
  if (
    startMinutesIst == null ||
    duration == null ||
    !Number.isFinite(startMinutesIst) ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return null;
  }
  return formatIstMinutesRange(startMinutesIst, startMinutesIst + duration);
}
