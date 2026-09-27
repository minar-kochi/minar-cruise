import { isPrivateSailingPackage } from "@/lib/validators/Package";
import { PackageSelect } from "@/db/data/dto/package";
import { RootState } from "@/lib/store/adminStore";
import { TExcludedOrganizedPackageData } from "@/Types/packages/package";
import { createSelector } from "@reduxjs/toolkit";

export const Packages = (state: RootState) => state.packages.OrganizedPackage;

/**
 * Every schedulable package in one list.
 *
 * The store still groups packages by PACKAGE_CATEGORY — that enum is untouched
 * — but a schedule no longer belongs to a category, so "which package is this
 * row pointing at" cannot be answered inside one group any more. That is why
 * the selectors below lost their `type` argument: their callers used to pass
 * the schedule's slot, and there is no slot to pass.
 *
 * Exclusive packages are pushed into several groups by `getOrganizedPackages`,
 * so this list can contain the same package twice. Harmless: every lookup here
 * is by id.
 */
export function flattenPackages(
  packages: TExcludedOrganizedPackageData | undefined,
): PackageSelect[] {
  // The packages slice starts empty and is filled by a dispatch in
  // StoreProvider, so this can run once before there is anything to flatten.
  if (!packages) return [];
  return [
    ...packages.breakfast,
    ...packages.lunch,
    ...packages.sunset,
    ...packages.dinner,
    ...packages.custom,
  ];
}

export const AllPackages = createSelector([Packages], flattenPackages);

export const SelectPackageById = createSelector(
  [AllPackages, (_: RootState, id: string | null | undefined) => id],
  (packages, id): PackageSelect | null =>
    id ? (packages.find((item) => item.id === id) ?? null) : null,
);

/**
 * Whether the given package is one that is never publicly bookable.
 *
 * This used to look up the first EXCLUSIVE-or-CUSTOM package within a slot's
 * group and compare ids, which answered "is this THE exclusive package of that
 * slot" — a question that only had one answer per slot. Asking the package's
 * own category is the same test without the detour.
 */
export const IsIdExclusive = createSelector(
  [SelectPackageById],
  (selected): boolean => !!selected && isPrivateSailingPackage(selected),
);
