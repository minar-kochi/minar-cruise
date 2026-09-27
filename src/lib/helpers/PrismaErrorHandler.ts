import {
  PrismaClientInitializationError,
  PrismaClientKnownRequestError,
  PrismaClientRustPanicError,
  PrismaClientUnknownRequestError,
  PrismaClientValidationError,
} from "@prisma/client/runtime/library";

export function ErrorLogger(error: unknown) {
  if (error instanceof PrismaClientValidationError) {
    console.log("Client validation Error");
    console.log("Issue:", error.message);
    return;
  }
  if (error instanceof PrismaClientUnknownRequestError) {
    console.log("Unknown client Request error");
    console.log(error.message);
    return;
  }
  if (error instanceof PrismaClientKnownRequestError) {
    console.log("Known client Request error");
    console.log(error.message);
    return;
  }
  if (error instanceof PrismaClientRustPanicError) {
    console.log("Prisma Engine Panic Error");
    console.log(error.message);
    return;
  }
}

/**
 * A database error from a Schedule write, turned into something an admin can
 * act on. Returns null when the error is not one of them, so the caller keeps
 * its generic 500 for genuine surprises.
 *
 * This exists because `createNewSchedule` answered a `Schedule_instants_present`
 * violation with "Something went wrong, Please try again. and report to
 * developer." and no log line at all — four files had to be read to learn that
 * an admin had typed a return time before a departure.
 *
 * CHECK violations are matched on the constraint NAME in the message text, not
 * on a code: Prisma has no mapped P-code for SQLSTATE 23514 and surfaces it as
 * a PrismaClientUnknownRequestError whose message embeds the raw connector
 * error. That the name survives into that message is already relied on by
 * tests/integration/booking-flows.test.ts, which asserts
 * `.rejects.toThrow(/Schedule_day_matches_startsAt/)`.
 */
export function scheduleWriteErrorMessage(error: unknown): string | null {
  if (error instanceof PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      // There is no longer any unique constraint on Schedule to violate:
      // 2026-08-decouple-slots dropped @@unique([day, schedulePackage]) and
      // replaced it with the Schedule_no_overlapping_sailings EXCLUDE, which
      // raises 23P01 and is handled below — not P2002.
      //
      // The branch that used to sit here matched on `f.includes("day") ||
      // f.includes("schedulePackage")` and returned "Schedule has been already
      // set for this date." It was unreachable once the constraint went, and
      // the `includes("day")` substring test would have misfired on any future
      // field whose name merely contains "day".
      return "A schedule like this already exists.";
    }
    if (error.code === "P2003") {
      return "Selected Package is not found on our database.";
    }
    if (error.code === "P2025") {
      return "Sorry, Schedule not found.";
    }
  }

  const text = error instanceof Error ? error.message : "";

  /**
   * 23P01 — the exclusion constraint, i.e. two things on the boat at once.
   *
   * Matched on TEXT rather than by narrowing to a Prisma error class, because
   * Postgres errors with no Prisma mapping arrive as
   * `PrismaClientUnknownRequestError` and carry no `.code`. Testing
   * `instanceof PrismaClientKnownRequestError` silently misses every one of
   * them — which is exactly how this constraint would have surfaced to a
   * customer as "Something went wrong" instead of "pick another time".
   *
   * Reachable only as a RACE: every writer runs `findOverlappingSchedule`
   * first, which produces the message naming the clashing sailing. This is the
   * fallback for the loser of a concurrent create.
   */
  if (text.includes("23P01") || text.includes("exclusion constraint")) {
    if (text.includes("Schedule_no_overlapping_sailings")) {
      return "Someone just booked that departure time. Please pick another time.";
    }
    return "That time is no longer free. Please pick another time.";
  }

  if (text.includes("23514") || text.includes("violates check constraint")) {
    // Section A should have made this one unreachable from the admin
    // procedures — deriveScheduleInstants no longer returns a null endsAt for a
    // sailing that has a package. Kept so the next bug of this shape is legible
    // on sight instead of after a four-file trace.
    if (text.includes("Schedule_instants_present")) {
      return "This schedule has no usable return time. Set both a departure and a return time and try again.";
    }
    if (text.includes("Schedule_instants_ordered")) {
      return "The return time must be after the departure time.";
    }
    if (text.includes("Schedule_day_matches_startsAt")) {
      return "The departure time does not fall on the selected date.";
    }
    // Added with the closure model in 2026-08-decouple-slots.
    if (text.includes("Schedule_closure_has_no_package")) {
      return "A closure applies to the whole boat and cannot be tied to a package.";
    }
    if (text.includes("Schedule_sailing_has_package")) {
      return "A sailing needs a package. Pick one and try again.";
    }
    return "The times for this schedule are not valid. Please check them and try again.";
  }

  return null;
}
