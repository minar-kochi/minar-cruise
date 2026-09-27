/**
 * The one rule for turning a schedule's day + times into absolute instants.
 *
 * Every writer of a Schedule row goes through here — the two admin procedures,
 * the payment webhook, and the migration backfill — so a schedule created at
 * 3am by a webhook and one created by an admin in the dashboard cannot end up
 * with instants derived by different rules.
 *
 * The inherit-or-override question used to be answered at every *read*
 * (`schedule.fromTime ?? package.fromTime ?? ""`), in ~130 places, which is why
 * a package with an unparseable time rendered as a bare " - " in some views and
 * correctly in others. It is now answered exactly once, here, at write time.
 */
import {
  IstDayKey,
  dayKeyOfDateColumn,
  istInstant,
  parseIstDayKey,
} from "@/lib/datetime";

export type ScheduleInstants = {
  startsAt: Date | null;
  endsAt: Date | null;
  isTimeOverridden: boolean;
};

/** A schedule with no departure at all — a BLOCKED slot marker. */
export const TIMELESS: ScheduleInstants = {
  startsAt: null,
  endsAt: null,
  isTimeOverridden: false,
};

function toDayKey(day: Date | IstDayKey | string): IstDayKey | null {
  if (day instanceof Date) return dayKeyOfDateColumn(day);
  return parseIstDayKey(day);
}

/**
 * A time-of-day override, or null if there isn't a usable one.
 *
 * MUST NOT use `||`: 0 is midnight, a perfectly legal departure, and also
 * falsy. The old `"4:30:PM"` string format could not express midnight at all,
 * so this is a state that only became reachable when the wire format became
 * numeric — and it would fail silently by inheriting the package's time.
 *
 * Out-of-range and non-integer values are treated as absent rather than
 * throwing, preserving the old behaviour where an unparseable override string
 * fell back to the package.
 */
function asMinuteOfDay(value: number | null | undefined): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < 1440
    ? value
    : null;
}

/**
 * Resolves the instants for one schedule.
 *
 * The overrides are minutes from IST midnight — what a `<input type="time">`
 * produces. Pass null to inherit the package's departure, which is the normal
 * case for AVAILABLE schedules.
 *
 * Callers holding the legacy `"4:30:PM"` strings parse at their own boundary
 * with `parseLegacyMeridiemTime`. Exactly one does: the migration backfill,
 * which reads columns the committed schema no longer declares.
 *
 * Returns TIMELESS when there is neither an override nor a package to inherit
 * from, which is what a BLOCKED row looks like.
 */
export function deriveScheduleInstants(args: {
  day: Date | IstDayKey | string;
  /** `Package.startMinutesIst`; null when the schedule has no package. */
  packageStartMinutesIst?: number | null;
  /** `Package.duration` in minutes; null when the schedule has no package. */
  packageDurationMinutes?: number | null;
  /** Explicit departure, minutes from IST midnight. Null inherits the package. */
  overrideStartMinutes?: number | null;
  /** Explicit return, minutes from IST midnight. Null derives from `duration`. */
  overrideEndMinutes?: number | null;
}): ScheduleInstants {
  const dayKey = toDayKey(args.day);
  if (!dayKey) return TIMELESS;

  const overrideStart = asMinuteOfDay(args.overrideStartMinutes);
  const startMin = overrideStart ?? args.packageStartMinutesIst ?? null;

  // No override and no package: a BLOCKED marker. It has no sailing.
  if (startMin === null) return TIMELESS;

  const overrideEnd = asMinuteOfDay(args.overrideEndMinutes);
  const rawEnd =
    overrideEnd ??
    (args.packageDurationMinutes != null
      ? startMin + args.packageDurationMinutes
      : null);

  const isTimeOverridden = overrideStart !== null && overrideEnd !== null;

  // A start with no duration and no return override. Unreachable from the two
  // admin procedures — Package.startMinutesIst and Package.duration are both
  // NOT NULL — but the function stays total rather than asserting it.
  if (rawEnd === null) {
    return {
      startsAt: istInstant(dayKey, startMin),
      endsAt: null,
      isTimeOverridden,
    };
  }

  /**
   * A return at or before the departure ALWAYS means the following IST day.
   *
   * There used to be a ceiling here — MAX_CRUISE_MINUTES = 360 — above which
   * such a pair was read as a typo and the schedule was written with
   * `endsAt: null`. That combination is illegal: the `Schedule_instants_present`
   * CHECK (prisma/sql/2026-08-tz/004_contract.sql) requires both instants on any
   * non-BLOCKED row. So a legitimate 23:00 -> 08:25 overnight cruise reached the
   * dashboard as an opaque 500 from a constraint violation the router then
   * discarded without logging. The ceiling was manufacturing the failure it
   * existed to prevent.
   *
   * Two times-of-day cannot distinguish "overnight" from "typo", so this no
   * longer tries. The cost is that a real typo becomes a long sailing instead of
   * an error — which `findOverlappingSchedule` then catches, because a window
   * that long collides with almost anything else on the calendar.
   *
   * `rawEnd === startMin` therefore reads as a 24-hour sailing. The refine in
   * ScheduleValidtor.ts rejects that at the wire before it gets here.
   *
   * The span is now bounded only by the inputs, and is provably at most 1440
   * minutes — `MAX_SAILING_MINUTES` in @/lib/helpers/scheduleOverlap depends on
   * that bound to size its index scan. The two must move together.
   */
  const endMin = rawEnd > startMin ? rawEnd : rawEnd + 1440;

  return {
    startsAt: istInstant(dayKey, startMin),
    endsAt: istInstant(dayKey, endMin),
    isTimeOverridden,
  };
}
