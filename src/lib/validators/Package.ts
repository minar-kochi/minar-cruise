import { $Enums } from "@prisma/client";

export type TPackagePrivacyColumns = {
  packageCategory: $Enums.PACKAGE_CATEGORY | string;
  isBookableOnline: boolean;
};

/**
 * A CUSTOM package that takes enquiries rather than bookings: the original
 * "Custom Packages" row, which exists so an admin can put a privately agreed
 * sailing on the calendar at whatever time was agreed.
 *
 * CUSTOM used to mean that unconditionally, which made the category a dead end:
 * a special-event package — a New Year's Eve cruise — had to be created as some
 * meal category it isn't, or it could never be sold. Now CUSTOM is just the
 * category with no built-in meaning, and whether it is public is the package's
 * own `isBookableOnline` setting.
 */
export function isEnquiryOnlyCustomPackage(pkg: TPackagePrivacyColumns) {
  return isPackageStatusCustom(pkg.packageCategory) && !pkg.isBookableOnline;
}

/**
 * A package whose sailings are private: they hold the boat for a party the
 * business arranged directly, rather than selling seats. Whole-boat charters
 * (EXCLUSIVE) and enquiry-only custom packages.
 */
export function isPrivateSailingPackage(pkg: TPackagePrivacyColumns) {
  return (
    isPackageStatusExclusive(pkg.packageCategory) ||
    isEnquiryOnlyCustomPackage(pkg)
  );
}

/**
 * Whether a new schedule for this package is publicly bookable or exclusive.
 *
 * Took a `scheduleTime: SCHEDULED_TIME` alongside the category until
 * 2026-08-decouple-slots, and tested BOTH for CUSTOM. That was one fact asked
 * twice: the slot was derived from the category in the first place, so a CUSTOM
 * slot could only ever accompany a CUSTOM package.
 *
 * Every CUSTOM package used to get EXCLUSIVE here, which also blocked the whole
 * date for every other package (see `getSchedulesByPackageIdAndDate`). Scheduling
 * a New Year's Eve cruise would have closed the dinner cruise that evening, and
 * the cruise itself could never be booked. Only private sailings are EXCLUSIVE now.
 */
export function ShouldStatusBeAvaiablePublicWithPackage(
  pkg: TPackagePrivacyColumns,
): $Enums.SCHEDULE_STATUS {
  return isPrivateSailingPackage(pkg) ? "EXCLUSIVE" : "AVAILABLE";
}

/**
 * False for packages whose sailings are private, which is also the set whose
 * admin schedules must carry an explicit time — a private sailing runs at
 * whatever time was agreed, not the package default.
 */
export function ShouldPackageBeAvailableForPublicToSchedule(
  pkg: TPackagePrivacyColumns,
) {
  return !isPrivateSailingPackage(pkg);
}
export type IsPackageTypeOrExclusiveChecker = {
  packageStatus: string;
  exclusive?: boolean;
};
export function isPackageStatusExclusive(packageStatus: string) {
  return packageStatus === $Enums.PACKAGE_CATEGORY.EXCLUSIVE;
}
export function isPackageStatusCustom(packageStatus: string) {
  return packageStatus === $Enums.PACKAGE_CATEGORY.CUSTOM;
}
export function isPackageStatusBreakfast({
  packageStatus,
  exclusive,
}: IsPackageTypeOrExclusiveChecker) {
  return (
    packageStatus === $Enums.PACKAGE_CATEGORY.BREAKFAST ||
    (exclusive && isPackageStatusExclusive(packageStatus))
  );
}

export function isPackageStatusLunch({
  packageStatus,
  exclusive,
}: IsPackageTypeOrExclusiveChecker) {
  return (
    packageStatus === $Enums.PACKAGE_CATEGORY.LUNCH ||
    (exclusive && isPackageStatusExclusive(packageStatus))
  );
}
export function isPackageStatusDinner({
  packageStatus,
  exclusive,
}: IsPackageTypeOrExclusiveChecker) {
  return (
    packageStatus === $Enums.PACKAGE_CATEGORY.DINNER ||
    (exclusive && isPackageStatusExclusive(packageStatus))
  );
}
export function isPackageStatusSunSet({
  packageStatus,
  exclusive,
}: IsPackageTypeOrExclusiveChecker) {
  return (
    packageStatus === $Enums.PACKAGE_CATEGORY.SUNSET ||
    (exclusive && isPackageStatusExclusive(packageStatus))
  );
}

export function isBreakFast(packageCategory: string) {
  if (packageCategory === $Enums.PACKAGE_CATEGORY.BREAKFAST) return true;
  return false;
}
export function isSunset(packageCategory: string) {
  if (packageCategory === $Enums.PACKAGE_CATEGORY.SUNSET) return true;
  return false;
}
export function isLunch(packageCategory: string) {
  if (packageCategory === $Enums.PACKAGE_CATEGORY.LUNCH) return true;
  return false;
}
export function isDinner(packageCategory: string) {
  return packageCategory === $Enums.PACKAGE_CATEGORY.DINNER;
}
export function isExclusive(packageCategory: string) {
  return packageCategory === $Enums.PACKAGE_CATEGORY.EXCLUSIVE;
}
