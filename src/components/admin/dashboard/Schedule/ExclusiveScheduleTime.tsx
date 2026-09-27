"use client";

import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { setUpdatableScheduleTime } from "@/lib/features/schedule/ScheduleSlice";
import { scheduleTimeDraft } from "@/lib/features/schedule/selector";
import {
  istMinutesToInput,
  istMinutesFromInput,
  returnsNextIstDay,
} from "@/lib/datetime";
import type { TSailingProps } from "./ScheduleSelector";

/**
 * Departure and return for one sailing.
 *
 * This replaces three coupled dropdowns (hour × minute × AM/PM) whose combined
 * value was string-joined into `"4:30:PM"`, dispatched to redux, and re-split on
 * the way back out. That format then had to be parsed everywhere it was read,
 * and its unpadded-hour variant was rejected by one of the two validators — so
 * a legal time could render as a bare " - ".
 *
 * A native `<input type="time">` gives a 24-hour `"HH:MM"` value, which converts
 * to minutes-from-midnight with no ambiguity and no meridiem to lose. The store
 * holds the minutes; IST is applied when the instant is resolved at write time.
 *
 * Rendered for EVERY schedule now, not just CUSTOM/EXCLUSIVE ones. The window is
 * what identifies a sailing since `@@unique([day, schedulePackage])` went away,
 * so "which of the day's departures is this" is a question only these two inputs
 * can answer. `scheduleTimeDraft` prefills them from the package's own departure,
 * which is what an admin creating an ordinary sailing still expects to see.
 */
export default function ScheduleTimeRange({
  scheduleId,
  disabled,
}: TSailingProps & { disabled?: boolean }) {
  const dispatch = useAppDispatch();
  const timer = useAppSelector((state) => scheduleTimeDraft(state, scheduleId));

  // The composer's row has no id yet, so it needs a stable id of its own for
  // the label/input association.
  const domId = scheduleId ?? "new-departure";

  const onChange = (field: "startMinutes" | "endMinutes", value: string) => {
    const minutes = istMinutesFromInput(value);
    // An empty or partially-typed input yields null; store it as-is rather than
    // coercing to 0, which would silently mean midnight.
    dispatch(setUpdatableScheduleTime({ scheduleId, field, minutes }));
  };

  return (
    <div className="flex gap-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${domId}-departs`}>Departs (IST)</Label>
        <Input
          id={`${domId}-departs`}
          type="time"
          disabled={disabled}
          value={
            timer.startMinutes != null
              ? istMinutesToInput(timer.startMinutes)
              : ""
          }
          onChange={(e) => onChange("startMinutes", e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${domId}-returns`}>Returns (IST)</Label>
        <Input
          id={`${domId}-returns`}
          type="time"
          disabled={disabled}
          value={
            timer.endMinutes != null ? istMinutesToInput(timer.endMinutes) : ""
          }
          onChange={(e) => onChange("endMinutes", e.target.value)}
        />
        {timer.startMinutes != null &&
        timer.endMinutes != null &&
        returnsNextIstDay(timer.startMinutes, timer.endMinutes) ? (
          <span className="text-xs text-muted-foreground">
            Returns the next day
          </span>
        ) : null}
      </div>
    </div>
  );
}
