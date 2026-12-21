"use client";
import { useId } from "react";

import { FormField } from "@/components/admin/ui";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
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
/**
 * A native time input that behaves on iOS Safari.
 *
 * There, an `<input type="time">` keeps its own intrinsic width (so in a
 * two-column row the second one ran off the edge of the sheet), grows taller
 * than its siblings, and renders NOTHING when empty — two blank boxes with no
 * hint they are tappable. `appearance-none` + `min-w-0` make it obey the column,
 * the fixed height lines it up, and the overlay says what to do while it is
 * empty. The overlay ignores pointer events, so the tap still opens the picker.
 */
function TimeInput({
  value,
  onChange,
  disabled,
  placeholder,
  className,
  ...aria
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder: string;
  // FormField's Slot hands id / aria-describedby / aria-invalid / its error
  // border class to its child. That child is this wrapper, so pass them on to
  // the real input — otherwise the label and error stop pointing at anything.
  className?: string;
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  return (
    <div className="relative">
      <Input
        {...aria}
        type="time"
        disabled={disabled}
        className={cn(
          // 16px text below sm: iOS zooms into any focused input smaller than that.
          "block h-11 w-full min-w-0 appearance-none text-base tabular-nums sm:h-10 sm:text-sm",
          "[&::-webkit-date-and-time-value]:text-left",
          !value && "text-transparent focus:text-foreground",
          className,
        )}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value ? null : (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base text-muted-foreground sm:text-sm [input:focus+&]:hidden"
        >
          {placeholder}
        </span>
      )}
    </div>
  );
}

export default function ScheduleTimeRange({
  scheduleId,
  disabled,
  showErrors = false,
  mode = "departure",
}: TSailingProps & {
  disabled?: boolean;
  /** A closure reads as "from / until", not "departs / returns". */
  mode?: "departure" | "closure";
  /** Mark empty fields once the operator has tried to save. */
  showErrors?: boolean;
}) {
  const dispatch = useAppDispatch();
  const timer = useAppSelector((state) => scheduleTimeDraft(state, scheduleId));

  // The composer's row has no id yet, so it needs a stable id of its own for
  // the label/input association.
  // Unique per instance: see ScheduleSelector.
  const instanceId = useId();
  const domId = scheduleId ?? `new-departure${instanceId}`;

  const onChange = (field: "startMinutes" | "endMinutes", value: string) => {
    const minutes = istMinutesFromInput(value);
    // An empty or partially-typed input yields null; store it as-is rather than
    // coercing to 0, which would silently mean midnight.
    dispatch(setUpdatableScheduleTime({ scheduleId, field, minutes }));
  };

  const crossesMidnight =
    timer.startMinutes != null &&
    timer.endMinutes != null &&
    returnsNextIstDay(timer.startMinutes, timer.endMinutes);

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4">
      <FormField
        id={`${domId}-departs`}
        label={mode === "closure" ? "Closed from (IST)" : "Departs (IST)"}
        error={
          showErrors && timer.startMinutes == null
            ? mode === "closure"
              ? "Set when the closure starts."
              : "Set a departure time."
            : undefined
        }
      >
        <TimeInput
          disabled={disabled}
          placeholder="Set time"
          value={
            timer.startMinutes != null
              ? istMinutesToInput(timer.startMinutes)
              : ""
          }
          onChange={(v) => onChange("startMinutes", v)}
        />
      </FormField>
      <FormField
        id={`${domId}-returns`}
        label={mode === "closure" ? "Reopens at (IST)" : "Returns (IST)"}
        help={
          crossesMidnight
            ? mode === "closure"
              ? "Reopens the next day (+1)."
              : "Returns the next day (+1)."
            : undefined
        }
        error={
          showErrors && timer.endMinutes == null
            ? mode === "closure"
              ? "Set when the boat reopens."
              : "Set a return time."
            : undefined
        }
      >
        <TimeInput
          disabled={disabled}
          placeholder="Set time"
          value={
            timer.endMinutes != null ? istMinutesToInput(timer.endMinutes) : ""
          }
          onChange={(v) => onChange("endMinutes", v)}
        />
      </FormField>
    </div>
  );
}
