import React from "react";
import { ActionBar } from "@/components/admin/ui";
import ScheduleAddButton from "./ScheduleAddButton";
import ScheduleUpdateButton from "./ScheduleUpdateButton";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import ScheduleBlockButton from "./ScheduleBlockButton";
import ScheduleUnblockButton from "./ScheduleUnblockButton";
import ScheduleDeleteButton from "./ScheduleDeleteButton";
import type { TSailingProps } from "./ScheduleSelector";

export type TMissingFields = { package?: boolean; times?: boolean };

/**
 * The actions under one departure's fields.
 *
 * The branch used to be "does this slot hold a schedule?", answered by probing a
 * record of five optional entries. It is now "is this card a saved sailing, or
 * the composer?", which `scheduleId === null` answers directly.
 *
 * Layout is ActionBar's rule: the destructive action sits on the left, the safe
 * primary on the right (and on top, full width, on phones), so a thumb aiming
 * for "save" never lands on "delete".
 */
export default function ScheduleButtonWrapper({
  scheduleId,
  label,
  onInvalid,
  stackFrom,
  layout,
  onDone,
  mode = "departure",
}: TSailingProps & {
  label: string;
  /** The composer marks the empty fields when an action is refused. */
  onInvalid?: (missing: TMissingFields) => void;
  /** Stack the buttons from this breakpoint up (the composer's narrow column). */
  stackFrom?: "lg";
  /** `stack` in the phone sheet: full width, primary on top. */
  layout?: "inline" | "stack";
  /** The composer only: a departure was added or a window closed. */
  onDone?: () => void;
  /**
   * The composer only. Each mode has exactly one action: adding a departure,
   * or closing the boat for the hours set. They used to share one row, so the
   * sheet titled "Add a departure" also offered a red "Close this window".
   */
  mode?: "departure" | "closure";
}) {
  const sailing = useAppSelector((state) =>
    state.schedule.currentDateSchedule.find((row) => row.id === scheduleId),
  );

  if (!sailing) {
    return (
      // Closing a window reuses the composer's time inputs: a closure is a
      // time range on this date with no package, so the admin describes it
      // exactly the way a departure is described.
      <ActionBar
        layout={layout}
        stackFrom={stackFrom}
        primary={
          mode === "closure" ? (
            <ScheduleBlockButton
              className="h-11 sm:h-10"
              onInvalid={() => onInvalid?.({ times: true })}
              onClosed={onDone}
            />
          ) : (
            <ScheduleAddButton onInvalid={onInvalid} onAdded={onDone} />
          )
        }
      />
    );
  }

  if (sailing.scheduleStatus === "BLOCKED") {
    return <ScheduleUnblockButton scheduleId={sailing.id} label={label} />;
  }

  return (
    <ActionBar
      stackFrom={stackFrom}
      destructive={<ScheduleDeleteButton scheduleId={sailing.id} label={label} />}
      primary={<ScheduleUpdateButton scheduleId={sailing.id} label={label} />}
    />
  );
}
