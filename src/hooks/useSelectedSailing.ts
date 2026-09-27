"use client";

import { trpc } from "@/app/_trpc/client";
import { useClientSelector } from "@/hooks/clientStore/clientReducers";
import { startOfMonthKey, type IstDayKey } from "@/lib/datetime";
import { pickSelectedSailing } from "@/lib/helpers/selectedSailing";
import { useMemo } from "react";

/**
 * The Schedule row for the date the customer currently has selected.
 *
 * Three separate surfaces need this same answer — the header's Time card, the
 * departure line in the booking card, and the lead-time countdown — and each
 * one used to substitute the package's own `startMinutesIst` instead. That is
 * the date-independent default, so every one of them printed (or counted down
 * to) 09:00 on a date an admin had moved to 10:00. The server does not: it
 * gates on `schedule.startsAt`, see `userBookingExistingScheduleTRPC`.
 *
 * Keyed on the month rather than the day so it shares one fetch with
 * `BookingFormCalender`, which needs the whole month for the calendar anyway.
 *
 * On a day with several sailings this is the one the customer CHOSE (the
 * store's `scheduleId`), resolved by the same `pickSelectedSailing` the
 * calendar submits from — so the Time card and the countdown follow the time
 * picker instead of always describing the day's earliest departure.
 */
export function useSelectedSailing({
  packageId,
  fallbackDate,
  fallbackScheduleId,
}: {
  packageId: string;
  /**
   * From `?selectedDate=` on the server. The store is normally seeded from that
   * param by `PackageForm`, which does not mount for a package that is not
   * bookable online.
   */
  fallbackDate?: IstDayKey;
  /**
   * From `?scheduleId=`, paired with `fallbackDate` and used only alongside
   * it: once the store has a date, the store's own choice wins, because the
   * URL's sailing belongs to the URL's date.
   */
  fallbackScheduleId?: string;
}) {
  const storeDate = useClientSelector((state) => state.package.date);
  const storeScheduleId = useClientSelector(
    (state) => state.package.scheduleId,
  );
  const date = storeDate ?? fallbackDate ?? null;
  const chosenScheduleId =
    storeDate !== null ? storeScheduleId : (fallbackScheduleId ?? null);

  const { data, isPending } = trpc.user.getSchedulesByPackageIdAndDate.useQuery(
    { packageId, date: date ? startOfMonthKey(date) : "" },
    { enabled: date !== null },
  );

  const schedule = useMemo(
    () =>
      pickSelectedSailing({
        schedules: data?.schedules,
        date,
        chosenScheduleId,
      }),
    [date, data, chosenScheduleId],
  );

  return {
    date,
    schedule,
    /** True only while a date is selected and its month is still in flight. */
    isPending: date !== null && isPending,
  };
}
