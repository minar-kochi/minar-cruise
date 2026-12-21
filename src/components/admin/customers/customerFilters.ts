import { formatDayKey, istToday, monthOfKey } from "@/lib/datetime";
import type { $Enums } from "@prisma/client";

/** Mirrors `filtersSchema` in server/routers/admin/people.ts. */
export type TCustomerFilters = {
  q: string;
  segment: "ALL" | "DROPPED" | "SAILED" | "REPEAT" | "UPCOMING";
  activeWithinDays: number | null;
  inactiveForDays: number | null;
  lastSailed: "WITHIN_6M" | "6_TO_12M" | "OVER_1Y" | null;
  categories: $Enums.PACKAGE_CATEGORY[];
  /** Sailed on any of these packages (ids). */
  packageIds: string[];
  group: "COUPLE" | "FAMILY" | "GROUP" | null;
  sailMonth: number | null;
  callableOnly: boolean;
  hideOnCallList: boolean;
};

export const EMPTY_FILTERS: TCustomerFilters = {
  q: "",
  segment: "ALL",
  activeWithinDays: null,
  inactiveForDays: null,
  lastSailed: null,
  categories: [],
  packageIds: [],
  group: null,
  sailMonth: null,
  callableOnly: false,
  hideOnCallList: false,
};

export const SEGMENTS: { value: TCustomerFilters["segment"]; label: string }[] = [
  { value: "ALL", label: "Everyone" },
  { value: "DROPPED", label: "Never booked" },
  { value: "SAILED", label: "Customers" },
  { value: "REPEAT", label: "Repeat" },
  { value: "UPCOMING", label: "Trip booked" },
];

export const CATEGORY_LABEL: Record<$Enums.PACKAGE_CATEGORY, string> = {
  BREAKFAST: "Breakfast",
  LUNCH: "Lunch",
  SUNSET: "Sunset",
  DINNER: "Dinner",
  EXCLUSIVE: "Exclusive",
  CUSTOM: "Event",
};

export const GROUP_LABEL: Record<NonNullable<TCustomerFilters["group"]>, string> = {
  COUPLE: "Couples",
  FAMILY: "Families with children",
  GROUP: "Groups of 10+",
};

export const LAST_SAILED_LABEL: Record<NonNullable<TCustomerFilters["lastSailed"]>, string> = {
  WITHIN_6M: "Sailed in the last 6 months",
  "6_TO_12M": "Last sailed 6 to 12 months ago",
  OVER_1Y: "Last sailed over a year ago",
};

export const ACTIVITY_OPTIONS: { value: string; label: string; within?: number; olderThan?: number }[] = [
  { value: "ANY", label: "Any time" },
  { value: "W7", label: "In the last 7 days", within: 7 },
  { value: "W30", label: "In the last 30 days", within: 30 },
  { value: "W90", label: "In the last 3 months", within: 90 },
  { value: "O90", label: "Not for 3 months or more", olderThan: 90 },
  { value: "O365", label: "Not for a year or more", olderThan: 365 },
];

export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * One-tap lists for the calls staff actually make. Each one is just a filter
 * preset; `reason` is what the call list will say they were added for.
 */
export function quickLists(): {
  id: string;
  label: string;
  reason: string;
  filters: TCustomerFilters;
}[] {
  const month = monthOfKey(istToday());
  const monthName = formatDayKey(istToday(), "month");
  return [
    {
      id: "dropped-recent",
      label: "Dropped out, last 3 months",
      reason: "Tried to book in the last 3 months, never did",
      filters: { ...EMPTY_FILTERS, segment: "DROPPED", activeWithinDays: 90, callableOnly: true, hideOnCallList: true },
    },
    {
      id: "dropped-older",
      label: "Dropped out, earlier",
      reason: "Tried to book a while ago, never did",
      filters: { ...EMPTY_FILTERS, segment: "DROPPED", inactiveForDays: 90, callableOnly: true, hideOnCallList: true },
    },
    {
      id: "anniversary",
      label: `Sailed in ${monthName} before`,
      reason: `Sailed with us in ${monthName} before`,
      filters: { ...EMPTY_FILTERS, segment: "SAILED", sailMonth: month, inactiveForDays: 180, callableOnly: true, hideOnCallList: true },
    },
    {
      id: "lapsed",
      label: "Not sailed for a year",
      reason: "Has not sailed with us for over a year",
      filters: { ...EMPTY_FILTERS, segment: "SAILED", lastSailed: "OVER_1Y", callableOnly: true, hideOnCallList: true },
    },
    {
      id: "groups",
      label: "Big groups",
      reason: "Came as a group of 10 or more",
      filters: { ...EMPTY_FILTERS, segment: "SAILED", group: "GROUP", callableOnly: true, hideOnCallList: true },
    },
    {
      id: "families",
      label: "Families",
      reason: "Sailed with children",
      filters: { ...EMPTY_FILTERS, segment: "SAILED", group: "FAMILY", callableOnly: true, hideOnCallList: true },
    },
    {
      id: "repeat",
      label: "Repeat customers",
      reason: "Has sailed with us more than once",
      filters: { ...EMPTY_FILTERS, segment: "REPEAT", callableOnly: true, hideOnCallList: true },
    },
  ];
}

/** Human chips for every filter that is on, each with how to turn it off. */
export function activeFilterChips(
  f: TCustomerFilters,
  /** Package id -> title and type, for the package chips. */
  packageInfo?: Map<string, { title: string; category: $Enums.PACKAGE_CATEGORY }>,
): { key: string; label: string; clear: (f: TCustomerFilters) => TCustomerFilters }[] {
  const chips: ReturnType<typeof activeFilterChips> = [];
  const act = ACTIVITY_OPTIONS.find(
    (o) => (o.within && o.within === f.activeWithinDays) || (o.olderThan && o.olderThan === f.inactiveForDays),
  );
  if (act) chips.push({ key: "activity", label: `Active: ${act.label.toLowerCase()}`, clear: (x) => ({ ...x, activeWithinDays: null, inactiveForDays: null }) });
  else if (f.activeWithinDays) chips.push({ key: "activity", label: `Active in the last ${f.activeWithinDays} days`, clear: (x) => ({ ...x, activeWithinDays: null }) });
  else if (f.inactiveForDays) chips.push({ key: "activity", label: `Quiet for ${f.inactiveForDays}+ days`, clear: (x) => ({ ...x, inactiveForDays: null }) });
  if (f.lastSailed) chips.push({ key: "lastSailed", label: LAST_SAILED_LABEL[f.lastSailed], clear: (x) => ({ ...x, lastSailed: null }) });
  // Picked packages decide the match; the types only narrowed the choice, so
  // they get a chip only while no package is picked. Removing a type removes
  // its packages too, keeping the two consistent.
  if (f.packageIds.length) {
    for (const id of f.packageIds)
      chips.push({ key: `pkg-${id}`, label: `Took ${packageInfo?.get(id)?.title ?? "a package"}`, clear: (x) => ({ ...x, packageIds: x.packageIds.filter((y) => y !== id) }) });
  } else {
    for (const c of f.categories)
      chips.push({ key: `cat-${c}`, label: `${CATEGORY_LABEL[c]} cruise`, clear: (x) => ({ ...x, categories: x.categories.filter((y) => y !== c), packageIds: x.packageIds.filter((id) => packageInfo?.get(id)?.category !== c) }) });
  }
  if (f.group) chips.push({ key: "group", label: GROUP_LABEL[f.group], clear: (x) => ({ ...x, group: null }) });
  if (f.sailMonth) chips.push({ key: "month", label: `Sailed in ${MONTHS[f.sailMonth - 1]}`, clear: (x) => ({ ...x, sailMonth: null }) });
  if (f.callableOnly) chips.push({ key: "callable", label: "Has a phone number", clear: (x) => ({ ...x, callableOnly: false }) });
  if (f.hideOnCallList) chips.push({ key: "hide", label: "Not already on the call list", clear: (x) => ({ ...x, hideOnCallList: false }) });
  return chips;
}

/** The wire shape: empty search and empty lists become absent. */
export function toQuery(f: TCustomerFilters) {
  return {
    ...f,
    q: f.q.trim() || null,
    categories: f.categories.length ? f.categories : null,
    packageIds: f.packageIds.length ? f.packageIds : null,
  };
}
