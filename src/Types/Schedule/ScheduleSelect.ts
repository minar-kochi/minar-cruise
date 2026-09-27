import type { IstDayKey } from "@/lib/datetime";
import { PackageSelect } from "@/db/data/dto/package";
import { TScheduleDataDayReplaceString } from "../type";
import { Dispatch, SetStateAction } from "react";
import { $Enums } from "@prisma/client";
import { getupComingScheduleDates } from "@/db/data/dto/schedule/schedule";

/**
 * A day used to be a RECORD of five optional slots — breakfast, lunch, sunset,
 * dinner, custom — because `@@unique([day, schedulePackage])` made that
 * literally the set of schedules a date could hold.
 *
 * 2026-08-decouple-slots removed that ceiling. A day now holds an arbitrary
 * number of departures distinguished only by their time window, so every shape
 * in this file that was keyed by slot is keyed by schedule id or is simply a
 * list, ordered by `startsAt`.
 */

/** One departure (or closure) as the admin dashboard sees it. */
export type TSailingRow = {
  id: string;
  day: IstDayKey;
  startsAt: Date | null;
  endsAt: Date | null;
  packageId: string | null;
  scheduleStatus: $Enums.SCHEDULE_STATUS;
  Package: {
    title: string;
    startMinutesIst: number | null;
  } | null;
};

/** The admin's current selection on the calendar: a date, and a row within it. */
export type TSelectedSailing = {
  day: IstDayKey;
  /** null while a date is chosen but no departure on it is. */
  scheduleId: string | null;
};

export type TScheduleSelect = {
  packages: PackageSelect[];
  selected: TScheduleDataDayReplaceString | null | undefined;
  setSelectedDate: Dispatch<SetStateAction<TSelectedSailing | null>>;
};

/**
 * What the admin has changed locally but has not saved yet.
 *
 * Three states per field, and all three are needed: `undefined` means untouched
 * (inherit the saved schedule, or the package's default when creating), `null`
 * means the admin cleared the input, and a number is an explicit override.
 *
 * This used to carry BOTH the legacy `fromTime`/`toTime` strings AND a
 * never-written `startsAt`/`endsAt` pair of Dates. Holding two representations
 * of the same fact is what let the dirty-check compare a field that nothing in
 * the app ever wrote, leaving the Update button permanently enabled.
 *
 * There is now ONE draft rather than five keyed by slot: the form creates a
 * single departure at a time, and the time range is what identifies it.
 */
export type TScheduleDraft = {
  packageId?: string | null;
  /** Departure, minutes from IST midnight. */
  startMinutes?: number | null;
  /** Return, minutes from IST midnight. */
  endMinutes?: number | null;
};

export type TRawOrganizedupComingSchedule = typeof getupComingScheduleDates;

export type TOrganizedupComingSchedule = Awaited<
  ReturnType<TRawOrganizedupComingSchedule>
>;

export type TExcludedOrganizedUpComingSchedule = Exclude<
  TOrganizedupComingSchedule,
  null
>;

export type TScheduleWithBookingCountWithId = {
  id: string;
  day: string;
  startsAt: Date | null;
  endsAt: Date | null;
  scheduleStatus: string;
  Booking: {
    id: string;
  }[];
  totalBookings: number;
}[];

export type TSchedulesData = {
  id: string;
  packageId: string | null;
  /**
   * A real Date. This was `Date | string` because tRPC serialised Dates to
   * strings without superjson, so the same field arrived as either type
   * depending on whether it came from the server or the wire — and every
   * consumer had to handle both. superjson revives it as a Date on both sides
   * now, so the union is gone.
   */
  day: Date;
  /**
   * The departure itself. This replaces `schedulePackage` as the thing that
   * tells one schedule on a date apart from another — which a slot name can no
   * longer do, because a date may now carry two sailings of the same package.
   */
  startsAt: Date | null;
  endsAt: Date | null;
  scheduleStatus: $Enums.SCHEDULE_STATUS;
};

export type ScheduleGrouped = {
  [key: string]: TSchedulesData[];
};

/** Admin store shape — keyed by IST day, like everything else in that store. */
export type TSchedulePackageData = TSailingRow;

export type GroupedSchedulePackageData = {
  [key: string]: TSchedulePackageData[];
};

export type InfinitySchedulePackageData = {
  schedules: TSchedulePackageData[];
  nextCursor?: string | undefined;
};

export type GroupedScheduleWithBookingCount = {
  [key: string]: TScheduleWithBookingCount[];
};

export type InfinitySchedulesWithBookingCount = {
  response: TScheduleWithBookingCount[];
  nextCursor?: string | undefined;
};

export type TScheduleWithBookingCount = {
  id: string;
  day: IstDayKey;
  startsAt: Date | null;
  endsAt: Date | null;
  scheduleStatus: $Enums.SCHEDULE_STATUS;
  Booking: number;
  Package: {
    title: string;
    startMinutesIst: number | null;
  } | null;
};
