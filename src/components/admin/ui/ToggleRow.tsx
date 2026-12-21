"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type ToggleRowProps = {
  id: string;
  label: ReactNode;
  /** What turning it on/off actually does, in one or two sentences. */
  description?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
};

/**
 * A boolean setting: checkbox, label, consequence. The whole row is the click
 * target. Stack several inside a <ToggleList> so they share one border.
 */
export function ToggleRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
  disabled = false,
  className,
}: ToggleRowProps) {
  const descriptionId = description ? `${id}-description` : undefined;
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex items-start gap-3 px-3 py-2.5",
        "transition-colors duration-150",
        disabled ? "cursor-not-allowed" : "cursor-pointer hover:bg-muted/60",
        className,
      )}
    >
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={descriptionId}
        onCheckedChange={(value) => onCheckedChange(value === true)}
        className="mt-0.5"
      />
      <span className={cn("min-w-0 flex-1", disabled && "opacity-60")}>
        <span className="block text-sm font-medium leading-5">{label}</span>
        {description ? (
          <span
            id={descriptionId}
            className="mt-0.5 block text-pretty text-[0.8125rem] leading-5 text-muted-foreground"
          >
            {description}
          </span>
        ) : null}
      </span>
    </label>
  );
}

/** One bordered block with hairlines between rows, instead of a box per row. */
export function ToggleList({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "divide-y overflow-hidden rounded-md border bg-card",
        className,
      )}
    >
      {children}
    </div>
  );
}
