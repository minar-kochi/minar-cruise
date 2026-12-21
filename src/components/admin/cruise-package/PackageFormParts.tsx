"use client";

// Pieces the package create/edit screens share and the admin kit does not
// have. Kept local on purpose: they encode package-screen conventions (the
// invalid-submit toast, the tab error frame), not general admin ones. Width
// is not one of them: AdminPage sets it for the whole page.

import { ErrorState } from "@/components/admin/ui";
import type { InputProps } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import type { FieldError, FieldErrors, FieldValues } from "react-hook-form";
import toast from "react-hot-toast";
import { DURATION_PRESETS, formatDuration } from "./packageLabels";

/**
 * handleSubmit's onInvalid for the package forms: every field already shows
 * its own message, the toast just names the first one so a phone user who
 * cannot see the field above the fold knows why nothing happened.
 */
export function toastFirstFieldError<T extends FieldValues>(
  formErrors: FieldErrors<T>,
) {
  const first = Object.values(formErrors).find(
    (e): e is FieldError => typeof e?.message === "string",
  )?.message;
  toast.error(first ?? "Check the highlighted fields.", { duration: 5000 });
}

/** A tab whose query failed: the message and a retry, in the tab's own frame. */
export function PackageTabError({
  title,
  message,
  onRetry,
  retrying,
  className,
}: {
  title: ReactNode;
  message?: ReactNode;
  onRetry: () => void;
  retrying?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn("rounded-lg border bg-card", className)}
    >
      <ErrorState
        title={title}
        description={message}
        onRetry={onRetry}
        retrying={retrying}
      />
    </div>
  );
}

/**
 * The props every rupee amount shares. The "₹" itself is FormField's
 * `prefix`, so the unit is read before the number:
 * `<FormField prefix="₹"><Input {...RUPEE_INPUT} {...register(...)} /></FormField>`.
 */
export const RUPEE_INPUT = {
  type: "number",
  inputMode: "decimal",
  step: "0.01",
  className: "tabular-nums",
} as const satisfies InputProps;

/**
 * One-tap durations under the minutes field. The field stays the source of
 * truth (any length from 15 minutes still works); these only type into it.
 */
export function DurationPresets({
  value,
  onPick,
  describedBy,
}: {
  value: number | null | undefined;
  onPick: (minutes: number) => void;
  /** The duration field's id, so the group is announced as belonging to it. */
  describedBy?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Common durations"
      aria-describedby={describedBy}
      className="mt-2 flex flex-wrap gap-1.5"
    >
      {DURATION_PRESETS.map((minutes) => {
        const active = value === minutes;
        return (
          <button
            key={minutes}
            type="button"
            aria-pressed={active}
            onClick={() => onPick(minutes)}
            className={cn(
              "h-8 rounded-md border px-2.5 text-[0.8125rem] tabular-nums transition-colors duration-150",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "border-primary/50 bg-brand-subtle font-medium text-brand-subtle-foreground"
                : "bg-card text-muted-foreground hover:border-foreground/25 hover:text-foreground",
            )}
          >
            {formatDuration(minutes)}
          </button>
        );
      })}
    </div>
  );
}
