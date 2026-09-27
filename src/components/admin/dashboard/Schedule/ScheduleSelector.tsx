"use client";
import { TExcludedOrganizedPackageData } from "@/Types/packages/package";
import ScheduleButtonWrapper from "./ScheduleButtonWrapper";
import React from "react";
import ScheduleSelect from "./ScheduleSelect";
import ScheduleTimeRange from "./ExclusiveScheduleTime";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { SelectPackageById } from "@/lib/features/Package/selector";
import { formatIstRange } from "@/lib/datetime";
import { cn } from "@/lib/utils";

/**
 * Still the key of a PACKAGE group — `PACKAGE_CATEGORY` is untouched, and the
 * packages store is still bucketed by it. It is no longer the key of anything
 * on the SCHEDULE side; `@/Types/type`'s `TScheduleSelector` is what remains of
 * that, and nothing in this folder uses it any more.
 */
export type TKeyOrganized = keyof TExcludedOrganizedPackageData;

/**
 * Every schedule screen addresses a departure by its id.
 *
 * `null` means the composer: a departure the admin is describing that does not
 * exist yet. A slot name could never express that — it named a place in the day
 * whether or not anything occupied it — which is why "is there a schedule here?"
 * used to be answered by probing a record for an id.
 */
export type TSailingProps = { scheduleId: string | null };

/**
 * How a departure is named now that it has no slot: its package and its window.
 *
 * The window is not decoration. Two sailings of the same package on one date are
 * exactly what removing `@@unique([day, schedulePackage])` allows, so the title
 * alone no longer identifies a row on screen.
 */
export function describeSailing(
  sailing: { startsAt: Date | null; endsAt: Date | null; scheduleStatus: string } | undefined,
  packageTitle: string | null | undefined,
): string {
  if (!sailing) return "New departure";
  const when = formatIstRange(sailing.startsAt, sailing.endsAt);
  if (sailing.scheduleStatus === "BLOCKED") return `Closed ${when}`;
  return `${packageTitle ?? "Unassigned"} · ${when}`;
}

/**
 * One card: one of the day's departures, or the composer for a new one.
 *
 * There used to be five of these on screen at all times, one per slot, whether
 * or not the date had anything in them. The day's list drives them now, so a
 * card exists because a sailing exists.
 */
export default function ScheduleSelector({ scheduleId }: TSailingProps) {
  const sailing = useAppSelector((state) =>
    state.schedule.currentDateSchedule.find((row) => row.id === scheduleId),
  );
  const packageDetails = useAppSelector((state) =>
    SelectPackageById(state, sailing?.packageId),
  );

  const isClosure = sailing?.scheduleStatus === "BLOCKED";
  const label = describeSailing(sailing, packageDetails?.title);

  return (
    <div
      className={cn(
        "my-2 transition-all duration-500 ease-in-out",
        isClosure ? "opacity-90" : "",
      )}
    >
      <label htmlFor="" className="my-0.5">
        {label}
      </label>
      <div className="flex gap-2">
        <ScheduleSelect
          key={`ScheduleSelect-select-box-${scheduleId ?? "new"}`}
          scheduleId={scheduleId}
        />
      </div>
      <div className="my-2">
        {/* A closure's window is fixed once written — retiming it would be a
            different closure — so the inputs are shown read-only rather than
            hidden, because the window is the only thing naming the row. */}
        <ScheduleTimeRange scheduleId={scheduleId} disabled={isClosure} />
      </div>
      <ScheduleButtonWrapper scheduleId={scheduleId} label={label} />
    </div>
  );
}
