"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  EmptyState,
  ErrorState,
  StatusBadge,
} from "@/components/admin/ui";
import ScheduleSelectorLoader from "@/components/admin/dashboard/Schedule/Loader/ScheduleSelectorLoader";
import {
  asStatusKey,
  sailingWindow,
} from "@/components/admin/dashboard/Schedule/SailingRow";
import { useScheduleDay } from "@/components/admin/dashboard/Schedule/useScheduleDay";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import {
  addDaysToKey,
  formatDayKey,
  istToday,
  type IstDayKey,
} from "@/lib/datetime";
import { AllPackages } from "@/lib/features/Package/selector";
import { cn } from "@/lib/utils";
import { CalendarPlus, ChevronRight, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

const UPCOMING_DAYS = 7;

/** Today's departures, read with the same query the schedule screen uses. */
export function TodaySailings() {
  const today = istToday();
  const packages = useAppSelector(AllPackages);
  const { data, isLoading, error, refetch, isRefetching } =
    trpc.admin.schedule.getSchedulesByDateOrNow.useQuery({
      ScheduleDate: today,
    });

  const sailings = useMemo(
    () =>
      [...(data ?? [])].sort(
        (a, b) => (a.startsAt?.getTime() ?? 0) - (b.startsAt?.getTime() ?? 0),
      ),
    [data],
  );

  let body: React.ReactNode;
  if (error) {
    body = (
      <ErrorState
        title="Couldn't load today's sailings"
        description={error.message}
        onRetry={() => refetch()}
        retrying={isRefetching}
      />
    );
  } else if (isLoading) {
    body = <ScheduleSelectorLoader />;
  } else if (sailings.length === 0) {
    body = (
      <EmptyState
        icon={CalendarPlus}
        title="Nothing scheduled today"
        description="Add today's departures on the Schedule screen."
        action={
          <Link
            href="/admin/schedule"
            className="inline-flex h-10 items-center rounded-md px-2 text-sm font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open schedule
          </Link>
        }
      />
    );
  } else {
    body = (
      <ul className="divide-y" aria-label="Today's sailings">
        {sailings.map((sailing) => {
          const status = asStatusKey(sailing.scheduleStatus);
          const title =
            sailing.scheduleStatus === "BLOCKED"
              ? "Boat closed"
              : (packages.find((p) => p.id === sailing.packageId)?.title ??
                "Package not found");
          return (
            <li
              key={sailing.id}
              className="flex min-h-11 items-center gap-3 px-4 py-2"
            >
              <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
                <span className="block whitespace-nowrap text-sm font-medium tabular-nums sm:w-48 sm:shrink-0">
                  {sailingWindow(sailing)}
                </span>
                <span className="block truncate text-sm text-muted-foreground sm:text-foreground">
                  {title}
                </span>
              </span>
              {status ? <StatusBadge status={status} /> : null}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <AdminSection
      // The page description already says the times are IST.
      title="Today's sailings"
      actions={
        // 40px tall for a thumb, pulled back by the padding so the text
        // still lines up with the section edge.
        <Link
          href="/admin/schedule"
          className="-mx-2 inline-flex h-9 items-center rounded-md px-2 text-sm font-medium text-brand underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Manage
        </Link>
      }
      flush
    >
      <div className="border-t">{body}</div>
    </AdminSection>
  );
}

/**
 * The next week at a glance, from the upcoming sailings the admin shell
 * already loads for the calendar dots. A day opens on the schedule screen.
 */
export function UpcomingDays() {
  const upcoming = useAppSelector((state) => state.schedule.upComingSchedules);
  const { load } = useScheduleDay();
  const router = useRouter();
  const [opening, setOpening] = useState<IstDayKey | null>(null);
  const today = istToday();

  const days = Array.from({ length: UPCOMING_DAYS }, (_, i) => {
    const day = addDaysToKey(today, i + 1);
    const onDay = upcoming.filter((s) => s.date === day);
    const closures = onDay.filter((s) => s.status === "BLOCKED").length;
    return { day, departures: onDay.length - closures, closures };
  });

  async function openDay(day: IstDayKey) {
    setOpening(day);
    try {
      await load(day);
      router.push("/admin/schedule");
    } finally {
      setOpening(null);
    }
  }

  return (
    <AdminSection title="Next 7 days" flush>
      <ul className="divide-y border-t">
        {days.map(({ day, departures, closures }) => {
          const parts = [
            departures > 0
              ? `${departures} ${departures === 1 ? "departure" : "departures"}`
              : null,
            closures > 0 ? "closed" : null,
          ].filter(Boolean);
          return (
            <li key={day}>
              <button
                type="button"
                onClick={() => openDay(day)}
                disabled={opening !== null}
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-sm lg:min-h-10",
                  "transition-colors duration-150 hover:bg-muted/60 disabled:cursor-wait",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
              >
                <span className="w-24 shrink-0 font-medium tabular-nums">
                  {formatDayKey(day, "dateLongWeekday").replace(/ \d{4}$/, "")}
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    parts.length === 0 && "text-muted-foreground",
                    closures > 0 && departures === 0 && "text-danger",
                  )}
                >
                  {parts.length > 0 ? parts.join(", ") : "Nothing scheduled"}
                </span>
                {opening === day ? (
                  <Loader2
                    className="size-4 shrink-0 animate-spin text-muted-foreground"
                    aria-label="Opening"
                  />
                ) : (
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </AdminSection>
  );
}
