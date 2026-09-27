import BookingScheduleTable from "./BookingSchedule";

/**
 * Thin wrapper around BookingScheduleTable.
 *
 * It used to render the schedule table itself, which is why the commented-out
 * `getManySchedulesAndTotalBookingCount()` call below survives. Everything that
 * work needed — the Table primitives, Badge, Link, CustomBookingBadge,
 * AlertDialog, Button and the two schedule DTOs — was still imported here and
 * used by nothing. Those imports were not harmless: an exported DTO that
 * something appears to import reads as live code, and two of them
 * (`getManySchedulesAndTotalBookingCount`, `getSchedulesAndBookingByDate`) carry
 * date filters that were being sized for impact as though this were a caller.
 *
 * `className` is accepted and deliberately NOT applied — it was already ignored
 * before this cleanup, and wiring it up now would change admin layout that
 * nobody has looked at. Left as-is rather than silently restyling a page.
 */
interface IAllSchedules {
  className?: string;
}

export default async function AllSchedules({ className }: IAllSchedules) {
  // const schedules = await getManySchedulesAndTotalBookingCount();
  // if (!schedules?.length) return <>No schedules found</>;

  return (
    <div className="">
      <BookingScheduleTable />
    </div>
  );
}
