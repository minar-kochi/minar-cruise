import {
  EMPTY_DISPLAY,
  formatIstMinutesRange,
  formatIstRange,
  istMinutesOfInstant,
} from "@/lib/datetime";

/**
 * What the customer-facing "Time" card should print for one (package, date).
 *
 * A package carries a date-independent default — `startMinutesIst` plus
 * `duration` — while a single sailing carries the instants it actually departs
 * and returns at, `Schedule.startsAt`/`endsAt`. An admin can move one date
 * without moving the package, so the two disagree by design; the package page
 * used to render only the default and therefore never showed the override at
 * all.
 *
 * No `server-only` import: this runs in the client component that reacts to the
 * selected date, and in unit tests.
 */

const MINUTES_PER_DAY = 1440;

export type SailingTimeDisplay = {
  label: string;
  /** The resolved time differs from the package default — worth telling the customer. */
  isRevised: boolean;
  /**
   * What this package normally departs and returns at, whatever the selected
   * date turned out to be. Only meaningful when `isRevised`, where callers use
   * it to explain the difference without spending a line of layout on it.
   */
  usualLabel: string;
};

export function resolveSailingTimeDisplay({
  packageStartMinutesIst,
  packageDurationMinutes,
  schedule,
}: {
  /**
   * Nullable because one caller reads them off the client store, which is
   * seeded from `/search`'s package list and can be empty. Mirrors
   * `deriveScheduleInstants`, which is nullable for the same reason.
   */
  packageStartMinutesIst?: number | null;
  packageDurationMinutes?: number | null;
  schedule?: { startsAt: Date | null; endsAt: Date | null } | null;
}): SailingTimeDisplay {
  const hasDefault =
    packageStartMinutesIst != null && packageDurationMinutes != null;

  // `(+1)` when it returns after midnight, matching `formatIstRange` on the
  // schedule's own instants — the two labels are compared for `isRevised`.
  const defaultLabel = hasDefault
    ? formatIstMinutesRange(
        packageStartMinutesIst,
        packageStartMinutesIst + packageDurationMinutes,
      )
    : EMPTY_DISPLAY;

  // Either instant missing means there is no sailing to describe — a BLOCKED
  // row is stored TIMELESS (both null), and `deriveScheduleInstants` also
  // returns a null `endsAt` for a duration it refuses to guess at. Falling back
  // to the default is the only honest answer in both cases.
  if (!schedule?.startsAt || !schedule.endsAt) {
    return { label: defaultLabel, isRevised: false, usualLabel: defaultLabel };
  }

  // Compared against the default rather than read off `Schedule.isTimeOverridden`.
  // That flag is only set when BOTH override minutes were supplied, so a
  // start-only override moves the real departure while leaving the flag false.
  // The question this answers is a display one: does this differ from the
  // number we would otherwise have printed? With no default to compare to,
  // nothing was going to be printed — so there is nothing to call revised.
  const expectedEnd = hasDefault
    ? (packageStartMinutesIst + packageDurationMinutes) % MINUTES_PER_DAY
    : null;
  const isRevised =
    hasDefault &&
    (istMinutesOfInstant(schedule.startsAt) !== packageStartMinutesIst ||
      istMinutesOfInstant(schedule.endsAt) !== expectedEnd);

  return {
    label: formatIstRange(schedule.startsAt, schedule.endsAt),
    isRevised,
    usualLabel: defaultLabel,
  };
}
