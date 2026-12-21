"use client";
import { useId } from "react";
import { TExcludedOrganizedPackageData } from "@/Types/packages/package";
import { FormField } from "@/components/admin/ui";
import ScheduleSelect from "./ScheduleSelect";
import ScheduleTimeRange from "./ExclusiveScheduleTime";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { DefaultMergedSchedule } from "@/lib/features/schedule/selector";
import { formatIstRange } from "@/lib/datetime";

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
 * The fields that describe one departure: package, departs, returns. Used by
 * the inline editor of a saved sailing and by the "Add a departure" composer
 * (`scheduleId === null`).
 */
export default function ScheduleSelector({
  scheduleId,
  errors = {},
  mode = "departure",
  inline = false,
}: TSailingProps & {
  /** Which empty fields to mark, once the operator has tried to act on them. */
  errors?: { package?: boolean; times?: boolean };
  /** A closure has no package: only the hours it covers. */
  mode?: "departure" | "closure";
  /** Package beside the times from `md` (a saved sailing's editor in the wide list). */
  inline?: boolean;
}) {
  const merged = useAppSelector((state) =>
    DefaultMergedSchedule(state, scheduleId),
  );
  // The composer (no id yet) can be mounted twice — page panel and Quick
  // schedule sheet — so its field ids must be unique per instance.
  const instanceId = useId();
  const domId = scheduleId ?? `new-departure${instanceId}`;

  return (
    <div
      className={
        inline
          ? "space-y-4 md:grid md:grid-cols-2 md:items-start md:gap-4 md:space-y-0"
          : "space-y-4"
      }
    >
      {mode === "closure" ? null : (
      <FormField
        id={`${domId}-package`}
        label="Package"
        help={
          scheduleId === null
            ? "Its usual times fill in below. Change them for a one-off sailing."
            : undefined
        }
        error={
          errors.package && !merged.packageId ? "Choose a package." : undefined
        }
      >
        <ScheduleSelect scheduleId={scheduleId} />
      </FormField>
      )}
      <ScheduleTimeRange
        scheduleId={scheduleId}
        showErrors={errors.times}
        mode={mode}
      />
    </div>
  );
}
