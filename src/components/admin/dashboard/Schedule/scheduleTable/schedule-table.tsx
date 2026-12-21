"use client";
import {
  formatDayKey,
  parseIstDayKey,
  type IstDayKey,
} from "@/lib/datetime";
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
  StatusBadge,
  SubmitButton,
  type DataColumn,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { setAllScheduleByDate } from "@/lib/features/schedule/ScheduleSlice";
import { CalendarX2, Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { useInView } from "react-intersection-observer";
import { asStatusKey, sailingWindow } from "../SailingRow";
import { useScheduleDay } from "../useScheduleDay";
import { AddOnDayButton, useQuickAddDeparture } from "../QuickAddDeparture";

const VIEW_BEFORE_PX = 50;

// There is no "Package Type" column any more. It rendered
// `schedule.schedulePackage`, the slot enum — which was the closest thing a
// schedule had to a name of its own. The window is what tells one of a date's
// departures from another now, and the package's own category belongs to the
// package, not to a sailing.
const COLUMNS: DataColumn[] = [
  { key: "date", header: "Date", className: "w-32 sm:w-36" },
  { key: "time", header: "Time (IST)", className: "sm:w-52" },
  { key: "package", header: "Package" },
  { key: "status", header: "Status", className: "w-28" },
  { key: "add", header: "Add a departure", srOnly: true, align: "right", className: "w-14" },
];

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Every upcoming sailing and closure, grouped by day, newest pages on scroll.
 *
 * Phones get the same rows as cards under a sticky date heading per day
 * (DataTable `cards`). A card opens its day on the Schedule screen, the way a
 * day in the dashboard's "Next 7 days" does, since that is where a sailing is
 * changed. The table from md up is unchanged.
 *
 * Each day also carries its own "Add" (in the sticky heading on phones, a
 * plus on the day's first row in the table): it opens the quick schedule sheet
 * on that day, so the list stays on screen and refreshes once the departure is
 * saved (ScheduleAddButton invalidates getSchedulesInfinity, this query).
 */
export default function ScheduleTable() {
  const dispatch = useAppDispatch();
  const groupedScheduleData = useAppSelector(
    (state) => state.schedule.AllSchedulesByDate,
  );
  const {
    data,
    fetchNextPage,
    isLoading,
    error,
    refetch,
    isRefetching,
    isFetchingNextPage,
    hasNextPage,
  } = trpc.admin.schedule.getSchedulesInfinity.useInfiniteQuery(
    {
      limit: 10,
    },
    {
      getNextPageParam: (lastPage) => lastPage?.nextCursor,
    },
  );

  useEffect(() => {
    // The store is keyed by IST day; the wire delivers real Dates. Normalise here,
    // at the single point where server data enters the store.
    dispatch(
      setAllScheduleByDate(
        data?.pages.map((page) => ({
          ...page,
          schedules: page.schedules.map(convertScheduleDataDateToDateString),
        })),
      ),
    );
  }, [dispatch, data?.pages]);

  const sortedEntries = Object.entries(groupedScheduleData).sort(
    ([dateA], [dateB]) => new Date(dateA).getTime() - new Date(dateB).getTime(),
  );

  const { load } = useScheduleDay();
  const router = useRouter();
  const [opening, setOpening] = useState<IstDayKey | null>(null);
  const quickAdd = useQuickAddDeparture();

  async function openDay(day: IstDayKey) {
    if (opening) return;
    setOpening(day);
    try {
      await load(day);
      router.push("/admin/schedule");
    } finally {
      setOpening(null);
    }
  }

  const packageLabelOf = (schedule: (typeof sortedEntries)[number][1][number]) =>
    schedule.scheduleStatus === "BLOCKED"
      ? "Boat closed"
      : (schedule.Package?.title ?? "No package");

  const cards = sortedEntries.map(([date, schedules]) => {
    const key = parseIstDayKey(date);
    const closures = schedules.filter((s) => s.scheduleStatus === "BLOCKED").length;
    const departures = schedules.length - closures;
    const meta = [
      departures > 0 ? plural(departures, "departure", "departures") : null,
      closures > 0 ? plural(closures, "closure", "closures") : null,
    ]
      .filter(Boolean)
      .join(", ");
    return (
      <CardGroup
        key={date}
        heading={key ? formatDayKey(key, "dateLongWeekday") : date}
        meta={meta}
        action={
          key ? (
            <AddOnDayButton
              day={key}
              variant="heading"
              openOn={quickAdd.openOn}
              opening={quickAdd.opening}
            />
          ) : undefined
        }
      >
        {schedules.map((schedule, index) => {
          const status = asStatusKey(schedule.scheduleStatus);
          const when = sailingWindow(schedule);
          const packageLabel = packageLabelOf(schedule);
          return (
            <MobileCard
              key={`${date}-${schedule.id}-${index}`}
              title={<span className="tabular-nums">{when}</span>}
              meta={[packageLabel]}
              status={
                status ? (
                  <StatusBadge status={status} />
                ) : (
                  schedule.scheduleStatus
                )
              }
              value={
                opening === key ? (
                  <Loader2
                    className="size-4 animate-spin text-muted-foreground"
                    aria-label="Opening"
                  />
                ) : undefined
              }
              onClick={key ? () => openDay(key) : undefined}
              label={
                key
                  ? `${when}, ${packageLabel}. Open ${formatDayKey(key, "dateLong")} in Schedule`
                  : undefined
              }
            />
          );
        })}
      </CardGroup>
    );
  });

  const { ref } = useInView({
    threshold: 0,
    rootMargin: `${VIEW_BEFORE_PX}px 0px`,
    onChange(inView) {
      if (inView && hasNextPage && !isFetchingNextPage) {
        fetchNextPage();
      }
    },
  });

  return (
    <DataTable
      columns={COLUMNS}
      caption="Upcoming sailings by day"
      bounded={false}
      cards={cards}
      isLoading={isLoading}
      skeletonRows={8}
      error={
        error ? (
          <ErrorState
            title="Couldn't load sailings"
            description={error.message}
            onRetry={() => refetch()}
            retrying={isRefetching}
          />
        ) : undefined
      }
      isEmpty={sortedEntries.length === 0}
      empty={
        <EmptyState
          icon={CalendarX2}
          title="No upcoming sailings"
          description="Departures and closures are listed here by day once you add them."
          action={
            <Button
              type="button"
              className="gap-1.5"
              disabled={quickAdd.opening !== null}
              onClick={() => quickAdd.openOn()}
            >
              <Plus className="size-4" aria-hidden />
              Add departure
            </Button>
          }
        />
      }
      footer={
        hasNextPage || isFetchingNextPage ? (
          <div ref={ref}>
            <SubmitButton
              type="button"
              variant="outline"
              size="sm"
              pending={isFetchingNextPage}
              pendingLabel="Loading"
              onClick={() => fetchNextPage()}
            >
              Load more
            </SubmitButton>
          </div>
        ) : undefined
      }
    >
      {sortedEntries.map(([date, schedules]) => {
        // `Object.entries` erases the key type, so re-validate rather than cast.
        const key = parseIstDayKey(date);
        return (
          <React.Fragment key={date}>
            {schedules.map((schedule, index) => {
              const status = asStatusKey(schedule.scheduleStatus);
              const first = index === 0;
              const packageLabel = packageLabelOf(schedule);
              return (
                <DataRow
                  key={`${date}-${schedule.id}-${index}`}
                  // Hairline only between days: a day's sailings read as one block.
                  className={
                    index === schedules.length - 1 ? undefined : "border-b-0"
                  }
                >
                  <DataCell className="whitespace-nowrap align-top">
                    {first ? (
                      <>
                        <span className="block font-medium tabular-nums">
                          {formatDayKey(key, "dateLong")}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {formatDayKey(key, "weekday")}
                        </span>
                      </>
                    ) : (
                      <span className="sr-only">
                        {formatDayKey(key, "dateLong")}
                      </span>
                    )}
                  </DataCell>
                  <DataCell className="tabular-nums">
                    <span className="block whitespace-nowrap">
                      {sailingWindow(schedule)}
                    </span>
                  </DataCell>
                  <DataCell>
                    <span
                      className={
                        schedule.Package?.title
                          ? undefined
                          : "text-muted-foreground"
                      }
                    >
                      {packageLabel}
                    </span>
                  </DataCell>
                  <DataCell>
                    {status ? (
                      <StatusBadge status={status} />
                    ) : (
                      schedule.scheduleStatus
                    )}
                  </DataCell>
                  <DataCell align="right" className="py-1">
                    {first && key ? (
                      <AddOnDayButton
                        day={key}
                        variant="row"
                        openOn={quickAdd.openOn}
                        opening={quickAdd.opening}
                      />
                    ) : null}
                  </DataCell>
                </DataRow>
              );
            })}
          </React.Fragment>
        );
      })}
    </DataTable>
  );
}
