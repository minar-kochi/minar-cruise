"use client";

import { StatusBadge, STATUS_META, type StatusKey } from "@/components/admin/ui";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { formatIstRange } from "@/lib/datetime";
import { SelectPackageById } from "@/lib/features/Package/selector";
import { isScheduleInputsChanged } from "@/lib/features/schedule/selector";
import { cn } from "@/lib/utils";
import { ChevronDown } from "lucide-react";
import ScheduleButtonWrapper from "./ScheduleButtonWrapper";
import ScheduleSelector, { describeSailing } from "./ScheduleSelector";
import ScheduleUnblockButton from "./ScheduleUnblockButton";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Prisma's SCHEDULE_STATUS values are all StatusBadge keys; guard anyway. */
export function asStatusKey(status: string): StatusKey | null {
  return status in STATUS_META ? (status as StatusKey) : null;
}

/**
 * The window as the operator reads it. A closure spanning the whole IST day
 * says so rather than "12:00 AM – 12:00 AM (+1)".
 */
export function sailingWindow(sailing: {
  startsAt: Date | null;
  endsAt: Date | null;
  scheduleStatus: string;
}): string {
  if (
    sailing.scheduleStatus === "BLOCKED" &&
    sailing.startsAt &&
    sailing.endsAt &&
    sailing.endsAt.getTime() - sailing.startsAt.getTime() >= DAY_MS
  ) {
    return "Whole day";
  }
  return formatIstRange(sailing.startsAt, sailing.endsAt);
}

/**
 * One line of the day's timetable: window, package, status. A departure
 * expands in place to its fields and actions; a closure carries its one
 * action (Reopen) on the line itself, because there is nothing to edit.
 */
export default function SailingRow({
  scheduleId,
  expanded,
  onToggle,
}: {
  scheduleId: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const sailing = useAppSelector((state) =>
    state.schedule.currentDateSchedule.find((row) => row.id === scheduleId),
  );
  const packageDetails = useAppSelector((state) =>
    SelectPackageById(state, sailing?.packageId),
  );
  const changed = useAppSelector((state) =>
    isScheduleInputsChanged(state, scheduleId),
  );

  if (!sailing) return null;

  const isClosure = sailing.scheduleStatus === "BLOCKED";
  const label = describeSailing(sailing, packageDetails?.title);
  const status = asStatusKey(sailing.scheduleStatus);
  const editorId = `sailing-${sailing.id}-editor`;

  // Phones: window on the first line, package on the second, "Unsaved
  // changes" on a third of its own (it used to ride the truncated package
  // line and was the first thing cut off). From sm: one line.
  const summary = (
    <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
      <span className="block whitespace-nowrap text-sm font-medium tabular-nums sm:w-48 sm:shrink-0">
        {sailingWindow(sailing)}
      </span>
      <span className="block min-w-0 text-sm sm:flex sm:items-center sm:gap-2">
        <span className="block truncate text-muted-foreground sm:text-foreground">
          {isClosure
            ? "Boat closed"
            : (packageDetails?.title ?? "Package not found")}
        </span>
        {changed.isAnyChanged ? (
          <span className="block shrink-0 text-xs font-medium text-warning-text">
            Unsaved changes
          </span>
        ) : null}
      </span>
    </span>
  );
  const badge = status ? <StatusBadge status={status} /> : null;

  return (
    <li>
      <div className="flex min-h-12 items-center gap-2 px-2 py-1">
        {isClosure ? (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-3 px-2 py-1.5">
              {summary}
            </div>
            {/* Badge over the button on phones: side by side with a window
                like "10:00 PM – 12:00 AM (+1)" they overflow a 375px row. */}
            <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
              {badge}
              <ScheduleUnblockButton scheduleId={sailing.id} label={label} />
            </div>
          </>
        ) : (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={editorId}
            onClick={onToggle}
            className={cn(
              "flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 text-left",
              "transition-colors duration-150 hover:bg-muted/60 active:bg-muted/60",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
          >
            <span className="sr-only">{expanded ? "Close" : "Edit"}</span>
            {summary}
            {badge}
            <ChevronDown
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
                expanded && "rotate-180",
              )}
              aria-hidden
            />
          </button>
        )}
      </div>
      {expanded && !isClosure ? (
        <div
          id={editorId}
          className="space-y-4 border-t bg-muted/40 px-4 py-3"
        >
          {/* Package and times on one row from md: the list is wide there. */}
          <ScheduleSelector scheduleId={sailing.id} inline />
          <ScheduleButtonWrapper scheduleId={sailing.id} label={label} />
        </div>
      ) : null}
    </li>
  );
}

