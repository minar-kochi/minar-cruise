export type TSubCodes =
  | "SCHEDULE_CONFLICT_WITH_PACKAGE"
  | "SCHEDULE_PICK_REQUIRED"
  | "TIME_WAS_OVERDUED"
  | "UNKNOWN";

/**
 * Hand-maintained mirror of `TSubCodes`. Kept because the value is needed at
 * runtime to recognise a conflict envelope on the wire; add to BOTH.
 */
export const subCodeArray: TSubCodes[] = [
  "SCHEDULE_CONFLICT_WITH_PACKAGE",
  "SCHEDULE_PICK_REQUIRED",
  "TIME_WAS_OVERDUED",
  "UNKNOWN",
];

/**
 * One departure the customer could pick instead.
 *
 * Only meaningful since 2026-08-decouple-slots: before it, a (package, date)
 * had at most one schedule, so "pick a different departure" was not a sentence
 * the system could say.
 */
export type TSailingAlternative = {
  scheduleId: string;
  /** Absolute instants. Rendered in IST at the display boundary, never here. */
  startsAt: Date;
  endsAt: Date;
  /** Clamped at 0 — the payment-time guard permits oversell, so this can go negative. */
  seatsLeft: number;
};

export type ScheduleConflictError = {
  title: string | null;
  slug: string | null;
  /**
   * Present only on `SCHEDULE_PICK_REQUIRED`: the package's other bookable
   * departures on the requested date, in running order.
   *
   * The customer's default departure was unavailable (closed, or taken by
   * another package) but the date itself is still sellable. The booking form
   * renders these as a picker and resubmits with an explicit `scheduleId`,
   * which the server then trusts instead of re-deriving.
   *
   * An EMPTY array is meaningful and different from absent: it says the date
   * was checked and has nothing bookable left, so the UI should say "no
   * departures available" rather than showing an empty picker.
   */
  alternatives?: TSailingAlternative[];
} & ErrorMessage;

export type ErrorMessage = {
  message: string;
  subCode: TSubCodes;
};
