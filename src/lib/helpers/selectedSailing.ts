import {
  dayKeyOfDateColumn,
  isWithinBookingWindow,
  type IstDayKey,
} from "@/lib/datetime";

/**
 * Which of a day's sailings the customer is looking at.
 *
 * Since 2026-08-decouple-slots a day can hold several sailings of one package
 * (a 15:30 and a 17:30 evening cruise). Every client surface used to answer
 * "the sailing for the selected date" with `schedules.find(day === date)` — the
 * EARLIEST one — so the later sailing could be seen in the admin dashboard and
 * booked by the server when given its id, yet no customer could ever choose it.
 *
 * The store now carries the chosen sailing's id next to the date. This is the
 * one place the pair is turned back into a row, shared by the calendar (which
 * submits the id), the header's Time card and the countdown (which display it),
 * so all three always agree on which departure is meant.
 *
 * The id is still DERIVED, never trusted: it is honoured only while it names a
 * sailing on the selected day. A chosen id left over from another date — the
 * store survives navigation, and the date can move without a click — falls
 * back to the first sailing of the new day instead of being submitted. That is
 * the same guarantee the calendar's stale-id fix established; the server's own
 * date check in `resolveSailingForBooking` remains the backstop.
 *
 * `schedules` must be ordered by `startsAt` ascending, which the month query
 * guarantees; "first" means earliest.
 */
export function pickSelectedSailing<
  T extends { id: string; day: Date },
>(args: {
  schedules: readonly T[] | undefined;
  date: IstDayKey | null;
  chosenScheduleId: string | null;
}): T | null {
  const { schedules, date, chosenScheduleId } = args;
  if (!date || !schedules) return null;
  const ofDay = schedules.filter((s) => dayKeyOfDateColumn(s.day) === date);
  if (!ofDay.length) return null;
  return (
    (chosenScheduleId !== null
      ? ofDay.find((s) => s.id === chosenScheduleId)
      : undefined) ?? ofDay[0]
  );
}

/**
 * Whether one sailing from the month query can still be booked right now:
 * AVAILABLE, before its own cut-off, and not full.
 *
 * Mirrors the server rather than inventing a rule — `isWithinBookingWindow`
 * against the sailing's own `startsAt` is the gate in
 * `reserveBookingAndCreateOrder`, and `Booking` here is already filtered by
 * `seatConsumingBookingWhere`, the same rule the month query uses to paint a
 * day full. Display only; the server decides.
 */
export function isSailingOpenForBooking(
  sailing: {
    scheduleStatus: string;
    startsAt: Date | null;
    Booking: readonly { totalBooking: number }[];
  },
  rule: { minLeadTimeHours: number; maxBoatSeat: number },
  now: Date = new Date(),
): boolean {
  if (sailing.scheduleStatus !== "AVAILABLE" || !sailing.startsAt) {
    return false;
  }
  if (
    !isWithinBookingWindow({
      departsAt: sailing.startsAt,
      minLeadTimeHours: rule.minLeadTimeHours,
      now,
    })
  ) {
    return false;
  }
  const booked = sailing.Booking.reduce((sum, b) => sum + b.totalBooking, 0);
  return booked < rule.maxBoatSeat;
}
