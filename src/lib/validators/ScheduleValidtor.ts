import { istDayKeySchema, istMinutesSchema } from "@/lib/datetime";
import { z } from "zod";
/**
 * `EnumScheduleTime` — the wire mirror of SCHEDULED_TIME — was removed by
 * 2026-08-decouple-slots. A schedule is created from a package and a time
 * range now; there is no slot to name.
 */

export const ScheduleSchema = z.object({
  /** Validated as a real IST day here, so the procedures need no date prologue. */
  ScheduleDate: istDayKeySchema,
});

/**
 * An admin's explicit departure/return for one schedule, as minutes from IST
 * midnight — the value a `<input type="time">` produces.
 *
 * This replaced a `{hours, min, Cycle}` object that the server re-joined into
 * the string `"4:30:PM"` nine lines later, and then validated with a stricter
 * pattern than the one that parsed it, so a 1–9 o'clock time was accepted by
 * one procedure and rejected by the other.
 *
 * `nullish` because both are genuinely optional: omitted means "inherit the
 * package's time", which is what every AVAILABLE schedule does.
 */
const overrideMinutes = {
  overrideStartMinutes: istMinutesSchema.nullish(),
  overrideEndMinutes: istMinutesSchema.nullish(),
};

/**
 * A departure and a return on the same minute.
 *
 * `deriveScheduleInstants` reads any `end <= start` as a midnight crossing —
 * there is no ceiling on a sailing's length any more — so equality silently
 * becomes a 24-hour cruise. Every CHECK constraint accepts that row, which is
 * exactly why it has to be caught here: nothing downstream will question it.
 *
 * A refine on the pair rather than a branch inside the derivation, so the
 * derivation stays total and cannot re-acquire the `endsAt: null` case that
 * produced the opaque 23514 this replaced.
 *
 * Only catches the both-overrides-equal case. An `overrideEndMinutes` that
 * happens to equal the package's own `startMinutesIst`, with no
 * `overrideStartMinutes`, still derives 24h — zod cannot see the package.
 * `findOverlappingSchedule` is what catches that one, because a day-long window
 * collides with essentially anything else on the calendar.
 *
 * Exported as a predicate + issue rather than as a schema wrapper because both
 * consumers reach for a ZodObject method first — `.required({ packageId: true })`
 * and `.extend({ date })` — and `.refine()` returns a ZodEffects, which has
 * neither. So the refine goes on last, at the procedure.
 */
export function hasDistinctSailingTimes(v: {
  overrideStartMinutes?: number | null;
  overrideEndMinutes?: number | null;
}): boolean {
  return (
    v.overrideStartMinutes == null ||
    v.overrideEndMinutes == null ||
    v.overrideStartMinutes !== v.overrideEndMinutes
  );
}

export const ZERO_LENGTH_SAILING_ISSUE: {
  message: string;
  path: (string | number)[];
} = {
  message: "Return time cannot be the same as the departure time.",
  // Not `as const`: zod's issue type wants a mutable (string | number)[].
  path: ["overrideEndMinutes"],
};

export const UpdatedDateScheduleSchema = z.object({
  ...overrideMinutes,
  packageId: z.string(),
});

/**
 * Closing the boat for a window on a date, or for the whole date.
 *
 * Both minutes omitted means the whole IST day — which is an ordinary closure
 * spanning 1440 minutes, not a separate kind of row.
 */
export const ScheduleClosureSchema = ScheduleSchema.extend({
  ...overrideMinutes,
});

export const ScheduleCreateSchema = ScheduleSchema.extend({
  packageId: z
    .string({
      message: "Package Id is required",
    })
    .optional(),
  ...overrideMinutes,
});

export type TScheduleSchema = z.infer<typeof ScheduleSchema>;
export type TScheduleCreateSchema = z.infer<typeof ScheduleCreateSchema>;
