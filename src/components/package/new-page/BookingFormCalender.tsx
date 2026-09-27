"use client";
import { trpc } from "@/app/_trpc/client";
import ClientCalenderScheduleDay from "@/components/calender/ClientCalenderScheduleDay";
import { Calendar } from "@/components/ui/calendar";
import {
  cn,
  filterDateFromCalender,
  latestDepartureByDayOf,
  parseDateFormatYYYMMDDToNumber,
} from "@/lib/utils";
import {
  isSailingOpenForBooking,
  pickSelectedSailing,
} from "@/lib/helpers/selectedSailing";
import {
  IstDayKey,
  calendarDateToDayKey,
  dayKeyOfDateColumn,
  formatDayKey,
  formatIstRange,
  istToday,
  startOfMonthKey,
} from "@/lib/datetime";
import { $Enums } from "@prisma/client";
import { AlertTriangle, Info, Loader2 } from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { SelectSingleEventHandler } from "react-day-picker";
import CalendarPopover from "./CalendarPopover";
import toast from "react-hot-toast";
import { useClientSelector } from "@/hooks/clientStore/clientReducers";
import { getPackageById } from "@/lib/features/client/packageClientSelectors";
import { useAppDispatch } from "@/hooks/adminStore/reducer";
import { setSailing } from "@/lib/features/client/packageClientSlice";
import { TPackageBookingRule } from "@/lib/config/bookingConfig.types";
import BookingCloseIn from "./booking-close-in";
import { keepPreviousData } from "@tanstack/react-query";

type TBookingFormCalender = {
  setFormDateValue: (value: string) => void;
  setScheduleId: (value: string | undefined) => void;
  packageId: string;
  packageCategory: $Enums.PACKAGE_CATEGORY;
  popoverCalender?: true | false;
  className?: string;
  /**
   * This package's resolved booking rule, read on the server and passed down.
   * Reading it from module constants here would bake the cutoff into the client
   * bundle and an admin edit could never reach the browser without a redeploy.
   */
  bookingRule: TPackageBookingRule;
};

/**
 * Parse a `YYYY-MM-DD` string back into a Date at LOCAL midnight.
 *
 * `new Date("2026-08-20")` parses as UTC midnight, which renders as the 19th for
 * anyone west of UTC — so the day the calendar highlights, and the month it
 * opens on, could disagree with the string the form is about to submit. These
 * strings were produced by the since-deleted `RemoveTimeStampFromDate`, which
 * formatted in local time,
 * so parsing them back in local time is what makes the round-trip exact.
 */
function parseLocalDate(value: string): Date | null {
  const parsed = parseDateFormatYYYMMDDToNumber(value);
  if (!parsed) return null;
  return new Date(parsed.year, parsed.month - 1, parsed.day);
}

export default function BookingFormCalender({
  setFormDateValue,
  setScheduleId,
  packageId,
  packageCategory,
  popoverCalender,
  className,
  bookingRule,
}: TBookingFormCalender) {
  const packageData = useClientSelector((state) =>
    getPackageById(state, packageId),
  );

  const date = useClientSelector((state) => state.package.date);
  const chosenScheduleId = useClientSelector(
    (state) => state.package.scheduleId,
  );
  const dispatch = useAppDispatch();

  /**
   * Seed the visible month from the current selection rather than from today.
   * The selected date lives in a store mounted on the (user) layout, so it
   * survives navigation between package pages and can be months away from now.
   * If its month is never fetched, the lookup below finds no schedule and an
   * available date silently falls into the "needs 30 guests" path.
   */
  const [month, setMonth] = useState<IstDayKey>(
    () => date ?? istToday(),
  );

  /**
   * For a package that sails only on admin-scheduled dates — New Year's Eve —
   * the month the calendar opens on is usually empty. These are what the
   * customer actually came for, so they are fetched up front, the calendar
   * opens on the first one's month, and they are listed as one-tap choices.
   */
  const onlyScheduled = bookingRule.onlyScheduledSailings;
  const { data: upcoming } = trpc.user.getUpcomingSailings.useQuery(
    { packageId },
    { enabled: onlyScheduled },
  );

  const jumpedToFirstSailing = useRef(false);
  useEffect(() => {
    if (!onlyScheduled || jumpedToFirstSailing.current || !upcoming) return;
    jumpedToFirstSailing.current = true;
    // The first sailing that can still be booked; a sold-out one is listed
    // (disabled) but is not where the calendar should open.
    const first = upcoming.find((s) => s.status === "open") ?? upcoming[0];
    // Leave the calendar alone if the customer already has one of this
    // package's sailings selected — that is where they left off.
    if (!first || upcoming.some((s) => s.day === date)) return;
    setMonth(first.day);
  }, [onlyScheduled, upcoming, date]);

  const { data, isPending, isError, refetch, isRefetching } =
    trpc.user.getSchedulesByPackageIdAndDate.useQuery(
      {
        packageId: packageId,
        /**
         * Normalised to the 1st so the query key is the month, which is all the
         * response actually depends on — the server derives its own bounds. The
         * header's Time card asks the same question keyed on the selected date,
         * and without this the two keys diverge the moment a date is picked and
         * every click costs a second identical request.
         */
        date: startOfMonthKey(month),
      },
      /**
       * Without this the query key changing (month paging) blanks `data` until
       * the new fetch lands, leaving a window where the calendar is rendered
       * with no schedules at all.
       */
      { placeholderData: keepPreviousData },
    );

  // These feed day-key comparisons downstream, so convert once here rather than
  // letting raw Dates and day keys mix in the calendar predicates. `item.day` is
  // a @db.Date column, so it is already a calendar day — reading its UTC fields
  // is what preserves it; shifting it into IST would be treating it as an
  // instant.
  const availableDateArray = data?.schedules
    .map((item) => dayKeyOfDateColumn(item.day))
    .filter((d): d is IstDayKey => d !== null);

  const blockedDateArray = data?.blockedScheduleDateArray
    .map((item) => dayKeyOfDateColumn(item.day))
    .filter((d): d is IstDayKey => d !== null);

  const disabledDays = data?.blockedScheduleDateArray.map((item) => ({
    day: item.day,
  }));

  /**
   * Each day's LATEST sailing of this package, for the calendar's cut-off. The
   * package's default time is only right for a day with no sailing; see
   * `cutOffDepartureForDay`. Memoised because both calendar predicates run it
   * for every cell on every render.
   */
  const latestDepartureByDay = useMemo(
    () => latestDepartureByDayOf(data?.schedules),
    [data],
  );

  /**
   * The schedule for the selected day, DERIVED from (selection, fetched
   * schedules) rather than assigned inside `onSelect`.
   *
   * It used to be a side effect of a click, which meant any path that moved the
   * date without a successful click left the previous day's id behind: `onSelect`
   * wrote the new date and then returned early when the month query had no data,
   * and a date carried in from another package page was never accompanied by a
   * click at all. The server then attached the booking to that stale id — days
   * away from what the customer picked. As a derived value the pair cannot drift:
   * whenever the date or the fetched schedules change, the id is recomputed or
   * cleared.
   *
   * A day can hold several sailings of one package, so the customer's CHOICE
   * among them (the store's `scheduleId`, set by the time picker and the
   * sailing chips) is an input too — without it this always resolved to the
   * earliest and the later sailing could not be booked from the page at all.
   * The choice is still only honoured while it names a sailing on the
   * selected day (`pickSelectedSailing`); otherwise the day's first sailing is
   * used, exactly as before. So the derived-not-assigned guarantee holds.
   */
  const selectedSchedule = useMemo(
    () =>
      pickSelectedSailing({
        schedules: data?.schedules,
        date,
        chosenScheduleId,
      }) ?? undefined,
    [date, data, chosenScheduleId],
  );

  /** This package's sailings on the selected day, earliest first. */
  const sailingsOfSelectedDay = useMemo(
    () =>
      date && data?.schedules
        ? data.schedules.filter((fv) => dayKeyOfDateColumn(fv.day) === date)
        : [],
    [date, data],
  );

  useEffect(() => {
    setScheduleId(selectedSchedule?.id);
  }, [selectedSchedule, setScheduleId]);

  const monthDate = useMemo(
    () => parseLocalDate(month) ?? new Date(Date.now()),
    [month],
  );

  const selectedDate = useMemo(
    () => (date ? parseLocalDate(date) : null) ?? new Date(Date.now()),
    [date],
  );

  /**
   * `isPending` alone is not enough: once react-query exhausts its retries the
   * query settles into an error state, `isPending` goes false and the overlay
   * would disappear while `data` is still undefined — leaving a fully clickable
   * calendar with no schedules behind it.
   */
  const isCalendarBusy = isPending || isError || !data;

  /**
   * One entry point for every way a sailing gets chosen. `scheduleId` null
   * means "this day, no particular sailing" — the derivation above then takes
   * the day's first.
   */
  function selectSailing(day: IstDayKey, scheduleId: string | null) {
    dispatch(setSailing({ day, scheduleId }));
    setFormDateValue(day);
  }

  const handleSelect: SelectSingleEventHandler = (
    selected,
    _day,
    modifiers,
  ) => {
    if (modifiers.disabled) {
      toast.error("This date is disabled");
      return;
    }

    if (!selected) return;

    const nextDate = calendarDateToDayKey(selected);
    const ofDay =
      data?.schedules.filter(
        (fv) => dayKeyOfDateColumn(fv.day) === nextDate,
      ) ?? [];

    /**
     * Preselect the day's first sailing that can still be booked. The
     * calendar keeps a day selectable while its LATEST sailing is open
     * (`cutOffDepartureForDay`), so on a day whose 09:00 has closed but whose
     * 23:00 has not, defaulting to the earliest would hand the customer a
     * departure the server refuses. With none open (or no sailing at all) the
     * id stays null and the day's first sailing is derived, as before.
     */
    const now = new Date();
    const firstOpen = ofDay.find((fv) =>
      isSailingOpenForBooking(fv, bookingRule, now),
    );
    selectSailing(nextDate, firstOpen?.id ?? null);

    // scheduleId is handled by the effect above; this only explains to the
    // customer why a day with no schedule yet carries a minimum party size.
    const hasSchedule = ofDay.length > 0;

    // A package whose rule sets no minimum (Sunset, by default) sails with any
    // party size, so there is nothing to warn about.
    const minGuests = bookingRule.minNewBookingCount;

    if (data && !hasSchedule && minGuests !== null) {
      toast(
        `This date requires at least ${minGuests} guests to set sail! 🌊✨`,
        {
          className:
            "rounded-full bg-blue-50 border h-20 text-xl border-blue-300 text-blue-900 shadow-md",
          duration: 5000,
          icon: <Info className="text-blue-600" />,
          position: "top-center",
          ariaProps: { "aria-live": "polite", role: "alert" },
        },
      );
    }
  };

  if (!packageData) return null;

  /**
   * One definition shared by the popover and inline layouts. These were two
   * byte-identical copies; the stale-id bug had to be fixed in both, and letting
   * them drift again is how it comes back.
   */
  const calendar = (
    <Calendar
      className={cn({ "p-0 py-3 px-2": !popoverCalender })}
      sizeMode={"lg"}
      mode="single"
      month={monthDate}
      onMonthChange={(nextMonth) => {
        setMonth(calendarDateToDayKey(nextMonth));
      }}
      disabled={(day) =>
        filterDateFromCalender({
          date: day,
          dateArray: disabledDays,
          startMinutesIst: packageData.startMinutesIst ?? 0,
          latestDepartureByDay,
          AvailableDate: availableDateArray,
          rule: bookingRule,
        })
      }
      classNames={
        popoverCalender
          ? { button: "[&>button]:aria-selected:bg-black" }
          : undefined
      }
      components={{
        DayContent: (props) =>
          ClientCalenderScheduleDay({
            AvailableDate: availableDateArray,
            props,
            packageCategory,
            blockedDate: blockedDateArray,
            startMinutesIst: packageData.startMinutesIst ?? 0,
            latestDepartureByDay,
            isLoading: isCalendarBusy,
            bookingRule,
          }),
      }}
      selected={selectedDate}
      onSelect={handleSelect}
    />
  );

  /**
   * Still covers the calendar on error — `isCalendarBusy` includes `isError`
   * for the reason given there — but SAYS so. It used to show "Loading
   * Schedules…" for an error too, so a query the server had refused (a private
   * package, a bad date) looked like a spinner that never finished, with no way
   * out but a reload. Once `data` is known-bad a retry button is the honest
   * affordance; react-query has already spent its own retries by this point.
   */
  const loadingOverlay = (
    <div
      className={cn("absolute inset-0 bg-gray-200/70 z-20", {
        hidden: !isCalendarBusy,
        "animate-pulse": !isError || isRefetching,
      })}
    >
      <div className="flex items-center justify-center w-full h-full">
        {isError && !isRefetching ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center gap-2 p-3 bg-white rounded-md text-center max-w-[80%]"
          >
            <div className="flex items-center gap-2 font-medium text-red-700">
              <AlertTriangle className="w-4 h-4" />
              <p>Couldn&apos;t load schedules</p>
            </div>
            <p className="text-xs text-muted-foreground">
              Please try again, or contact us to book.
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded-md border px-3 py-1 text-sm hover:bg-muted"
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-2 p-2 bg-white rounded-md">
            <Loader2 className="animate-spin" />
            <p>Loading Schedules...</p>
          </div>
        )}
      </div>
    </div>
  );

  /**
   * The time picker: shown only when the selected day holds more than one
   * sailing of this package, which is the only case where a date alone does
   * not say which departure the customer means. A sailing that is full or past
   * its own cut-off stays listed (so the day's timetable reads whole) but
   * cannot be chosen.
   */
  const pickerNow = new Date();
  const timePicker =
    sailingsOfSelectedDay.length > 1 ? (
      <div className="mt-3 w-full space-y-2">
        <p className="text-sm font-semibold">
          This date has {sailingsOfSelectedDay.length} sailings — choose a time
        </p>
        <div className="flex flex-wrap gap-2" role="group">
          {sailingsOfSelectedDay.map((sailing) => {
            const isOpen = isSailingOpenForBooking(
              sailing,
              bookingRule,
              pickerNow,
            );
            const isChosen = sailing.id === selectedSchedule?.id;
            return (
              <button
                key={sailing.id}
                type="button"
                disabled={!isOpen}
                aria-pressed={isChosen}
                onClick={() => {
                  if (date) selectSailing(date, sailing.id);
                }}
                className={cn(
                  "rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted",
                  {
                    "border-black bg-muted font-medium": isChosen,
                    "cursor-not-allowed opacity-50 line-through hover:bg-transparent":
                      !isOpen,
                  },
                )}
              >
                {formatIstRange(sailing.startsAt, sailing.endsAt)}
              </button>
            );
          })}
        </div>
      </div>
    ) : null;

  return (
    <>
      <BookingCloseIn
        disabled={disabledDays}
        packageId={packageId}
        bookingRule={bookingRule}
      />
      {popoverCalender ? (
        <CalendarPopover date={date}>
          <div
            className={cn(
              "rounded-md overflow-hidden shadow-xl   bg-primary-foreground   relative",
              className,
            )}
          >
            {calendar}
            {loadingOverlay}
          </div>
        </CalendarPopover>
      ) : (
        <div className="  py-4 rounded-md overflow-hidden shadow-xl    bg-primary-foreground  border-black relative">
          {calendar}
          {loadingOverlay}
        </div>
      )}
      {timePicker}
      {onlyScheduled && upcoming ? (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-semibold">
            {upcoming.length
              ? "This cruise sails only on these dates"
              : "No sailings are scheduled for this cruise yet. Please check back soon or contact us."}
          </p>
          <div className="flex flex-wrap gap-2">
            {/*
             * Each chip is ONE sailing, so it selects that sailing's id, not
             * just its day — two chips on the same date used to both land on
             * the earlier one — and highlights by id for the same reason.
             * `status` comes from the server (cut-off already filtered out,
             * full / blocked marked), so a chip is never offered for what the
             * booking path would refuse.
             */}
            {upcoming.map((sailing) => {
              const isOpen = sailing.status === "open";
              return (
                <button
                  key={sailing.id}
                  type="button"
                  disabled={!isOpen}
                  aria-pressed={sailing.id === selectedSchedule?.id}
                  onClick={() => {
                    setMonth(sailing.day);
                    selectSailing(sailing.day, sailing.id);
                  }}
                  className={cn(
                    "rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-muted",
                    {
                      "border-black bg-muted": sailing.id === selectedSchedule?.id,
                      "cursor-not-allowed opacity-50 hover:bg-transparent":
                        !isOpen,
                    },
                  )}
                >
                  <span className="block font-medium">
                    {formatDayKey(sailing.day, "dateLongWeekday")}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {formatIstRange(sailing.startsAt, sailing.endsAt)}
                    {sailing.status === "full" && " · Sold out"}
                    {sailing.status === "blocked" && " · Unavailable"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <div className="my-2">
        <p className="pb-5 font-semibold text-sm">
          <sup>*</sup>Boarding Time: 30 mins before schedule time
        </p>
        <p className="text-xs pb-2 font-semibold text-center">
          All Date are in IST
          <br />
          <span>(Indian Standard Time)</span>
        </p>
      </div>
    </>
  );
}
