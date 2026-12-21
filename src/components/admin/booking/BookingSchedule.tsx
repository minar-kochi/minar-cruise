"use client";
import { formatIstRange } from "@/lib/datetime";
import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";

import { trpc } from "@/app/_trpc/client";
import {
  CardGroup,
  DataCell,
  DataRow,
  DataTable,
  EmptyState,
  ErrorState,
  MobileCard,
  type DataColumn,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { MAX_BOAT_SEAT } from "@/constants/config/business";
import { VIEW_BEFORE_PX } from "@/constants/config";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { setScheduleForBooking } from "@/lib/features/schedule/ScheduleSlice";
import { formatDayKey } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect } from "react";
import { useInView } from "react-intersection-observer";

const COLUMNS: DataColumn[] = [
  { key: "date", header: "Date", className: "w-36" },
  { key: "time", header: "Time", hideBelow: "sm" },
  { key: "package", header: "Package" },
  { key: "booked", header: "Booked", align: "right", className: "w-24" },
  { key: "left", header: "Seats left", align: "right", className: "w-24" },
];

export default function BookingSchedule() {
  const dispatch = useAppDispatch();
  const { SchedulesWithBookingData } = useAppSelector(
    (state) => state.schedule,
  );

  // "Seats left" is capacity minus bookings, and capacity is admin-editable.
  const { data: bookingConfig } =
    trpc.admin.bookingConfig.getBookingConfig.useQuery();
  // MAX_BOAT_SEAT only covers the first render, before the query resolves.
  const maxBoatSeat = bookingConfig?.maxBoatSeat ?? MAX_BOAT_SEAT;

  const router = useRouter();
  const {
    isLoading,
    data: bookingSchedules,
    fetchNextPage,
    hasNextPage,
    isFetching,
    isFetchingNextPage,
    error,
    refetch,
    isRefetching,
  } = trpc.admin.booking.bookingScheduleInfinity.useInfiniteQuery(
    {},
    {
      getNextPageParam: (lastPage) => lastPage?.nextCursor,
    },
  );

  const { ref } = useInView({
    threshold: 0,
    rootMargin: `${VIEW_BEFORE_PX}px 0px`,
    onChange(inView) {
      if (inView && hasNextPage && !isFetchingNextPage) {
        fetchNextPage();
      }
    },
  });

  useEffect(() => {
    dispatch(
      setScheduleForBooking(
        bookingSchedules?.pages.map((page) => ({
          ...page,
          response: page.response.map(convertScheduleDataDateToDateString),
        })),
      ),
    );
  }, [bookingSchedules?.pages, dispatch]);

  const sortedScheduleArray = Object.entries(SchedulesWithBookingData).sort(
    ([dateA], [dateB]) => new Date(dateA).getTime() - new Date(dateB).getTime(),
  );

  // Rows reach the table through the store (the effect above), one render
  // after the query. Until then keep the skeleton rather than flash "empty".
  const queryHasRows =
    bookingSchedules?.pages.some((page) => page.response.length > 0) ?? false;
  const waitingForStore = queryHasRows && sortedScheduleArray.length === 0;

  const seatsLabel = (seatsLeft: number) =>
    seatsLeft === 0
      ? "Full"
      : seatsLeft < 0
        ? `Over by ${-seatsLeft}`
        : seatsLeft;

  // Phones: one group per sailing day, a card per sailing. The store already
  // keys the sailings by day, so each entry is one group.
  const cards = sortedScheduleArray.map(([date, schedules]) => {
    const booked = schedules.reduce((sum, s) => sum + s.Booking, 0);
    return (
      <CardGroup
        key={date}
        heading={formatDayKey(schedules[0]?.day, "dateLongWeekday")}
        meta={`${schedules.length} ${schedules.length === 1 ? "sailing" : "sailings"}, ${booked} booked`}
      >
        {schedules.map((schedule, index) => {
          const seatsLeft = maxBoatSeat - schedule.Booking;
          return (
            <MobileCard
              key={`${date}-${schedule.id}-${index}`}
              href={`/admin/booking/view/${schedule.id}`}
              title={schedule.Package?.title ?? "Untitled package"}
              meta={[
                formatIstRange(schedule.startsAt, schedule.endsAt),
                `${schedule.Booking} booked`,
              ]}
              value={
                <span
                  className={cn(
                    "font-normal text-muted-foreground",
                    seatsLeft <= 0 && "font-medium text-danger",
                  )}
                >
                  {seatsLeft > 0 ? (
                    <>
                      <span className="font-medium text-foreground">
                        {seatsLeft}
                      </span>{" "}
                      left
                    </>
                  ) : (
                    seatsLabel(seatsLeft)
                  )}
                </span>
              }
            />
          );
        })}
      </CardGroup>
    );
  });

  return (
    <DataTable
      caption="Scheduled sailings with booked and free seats"
      columns={COLUMNS}
      cards={cards}
      isLoading={isLoading || waitingForStore}
      skeletonRows={8}
      error={
        error && !bookingSchedules ? (
          <ErrorState
            title="Couldn't load the sailings"
            description={error.message}
            onRetry={() => refetch()}
            retrying={isRefetching}
          />
        ) : undefined
      }
      // The sentinel `ref` above was never attached to anything, so only the
      // first page of sailings ever loaded. It lives in the footer now, with a
      // button for when the observer does not fire (short lists, zoomed out).
      footer={
        hasNextPage ? (
          <div ref={ref}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isFetchingNextPage}
              onClick={() => fetchNextPage()}
            >
              {isFetchingNextPage ? "Loading" : "Load more sailings"}
            </Button>
          </div>
        ) : undefined
      }
      isEmpty={sortedScheduleArray.length === 0}
      empty={
        <EmptyState
          icon={CalendarDays}
          title="No sailings scheduled"
          description="Add a departure on the schedule and its bookings show up here."
          action={
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/schedule">Open schedule</Link>
            </Button>
          }
        />
      }
    >
      {sortedScheduleArray.map(([date, schedules], groupIndex) => (
        <React.Fragment key={`${groupIndex}`}>
          {schedules.map((schedule, index) => {
            const formattedDate = formatDayKey(schedule.day, "dateMedium");
            const formattedDay = formatDayKey(schedule.day, "weekday");
            const timeSlot = formatIstRange(schedule.startsAt, schedule.endsAt);
            const href = `/admin/booking/view/${schedule.id}`;
            const seatsLeft = maxBoatSeat - schedule.Booking;
            const firstOfDay = index === 0;
            return (
              <DataRow
                key={`${date}-${schedule.id}-${index}`}
                onClick={() => router.push(href)}
                className={cn(
                  "cursor-pointer",
                  // A heavier rule where a new date starts; rows of one day read as a block.
                  firstOfDay &&
                    groupIndex > 0 &&
                    "border-t border-t-foreground/15",
                )}
              >
                <DataCell className="align-top">
                  {firstOfDay ? (
                    <>
                      <span className="block font-medium">{formattedDate}</span>
                      <span className="block text-xs text-muted-foreground">
                        {formattedDay}
                      </span>
                    </>
                  ) : (
                    <span className="sr-only">
                      {formattedDate}, {formattedDay}
                    </span>
                  )}
                </DataCell>
                <DataCell
                  hideBelow="sm"
                  className="whitespace-nowrap tabular-nums"
                >
                  {timeSlot}
                </DataCell>
                <DataCell>
                  {/* The real link: the row click is a mouse shortcut for it. */}
                  <Link
                    href={href}
                    onClick={(e) => e.stopPropagation()}
                    className="rounded-sm font-medium hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {schedule.Package?.title ?? "Untitled package"}
                  </Link>
                  <span className="block text-xs text-muted-foreground tabular-nums sm:hidden">
                    {timeSlot}
                  </span>
                </DataCell>
                <DataCell numeric>{schedule.Booking}</DataCell>
                <DataCell
                  numeric
                  className={cn(seatsLeft <= 0 && "font-medium text-danger")}
                >
                  {seatsLabel(seatsLeft)}
                </DataCell>
              </DataRow>
            );
          })}
        </React.Fragment>
      ))}
    </DataTable>
  );
}
