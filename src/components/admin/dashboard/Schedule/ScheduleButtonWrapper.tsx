import React from "react";
import ScheduleAddButton from "./ScheduleAddButton";
import ScheduleUpdateButton from "./ScheduleUpdateButton";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import ScheduleBlockButton from "./ScheduleBlockButton";
import ScheduleUnblockButton from "./ScheduleUnblockButton";
import ScheduleDeleteButton from "./ScheduleDeleteButton";
import { Input } from "@/components/ui/input";
import type { TSailingProps } from "./ScheduleSelector";

/**
 * The actions available on one card.
 *
 * The branch used to be "does this slot hold a schedule?", answered by probing a
 * record of five optional entries. It is now "is this card a saved sailing, or
 * the composer?", which `scheduleId === null` answers directly.
 */
export default function ScheduleButtonWrapper({
  scheduleId,
  label,
}: TSailingProps & { label: string }) {
  const sailing = useAppSelector((state) =>
    state.schedule.currentDateSchedule.find((row) => row.id === scheduleId),
  );

  if (!sailing) {
    return (
      <>
        <div className="my-2">
          <ScheduleAddButton />
        </div>
        <div className="">
          {/* Closing a window reuses the composer's time inputs: a closure is a
              time range on this date with no package, so the admin describes it
              exactly the way a departure is described. */}
          <ScheduleBlockButton />
        </div>
      </>
    );
  }

  return (
    <div className="my-2">
      {sailing.scheduleStatus === "BLOCKED" ? (
        <>
          <Input placeholder={label} disabled className="my-1" />
          <ScheduleUnblockButton scheduleId={sailing.id} label={label} />
        </>
      ) : (
        <>
          <ScheduleUpdateButton scheduleId={sailing.id} label={label} />
          <ScheduleDeleteButton scheduleId={sailing.id} label={label} />
        </>
      )}
    </div>
  );
}
