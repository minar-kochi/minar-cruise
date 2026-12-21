"use client";

import { cn } from "@/lib/utils";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { FieldError } from "./FormField";

export type ChoiceOption<T extends string> = {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  /**
   * An inline control that belongs to this choice (e.g. the number input for
   * "Custom"). It is inert until the choice is selected, and selecting the
   * choice by clicking its row focuses the first input inside it.
   */
  addon?: ReactNode;
};

export type ChoiceGroupProps<T extends string> = {
  /** Radio `name`; must be unique on the page. */
  name: string;
  legend: ReactNode;
  help?: ReactNode;
  error?: ReactNode;
  value: T;
  onChange: (value: T) => void;
  options: ChoiceOption<T>[];
  /** Disables every option (and its addon) via <fieldset disabled>. Say why in `help`. */
  disabled?: boolean;
  className?: string;
};

/**
 * Radio cards: a <fieldset> of native radios, one bordered row per option.
 * Native radios give arrow-key navigation and form semantics for free; the row
 * is the click target. Use it for 2-4 mutually exclusive choices whose labels
 * need a sentence. For more options, or one-word ones, use a Select.
 */
export function ChoiceGroup<T extends string>({
  name,
  legend,
  help,
  error,
  value,
  onChange,
  options,
  disabled = false,
  className,
}: ChoiceGroupProps<T>) {
  const baseId = useId();
  const helpId = help ? `${baseId}-help` : undefined;
  const errorId = error ? `${baseId}-error` : undefined;
  const rootRef = useRef<HTMLFieldSetElement>(null);
  // Set when a row click (not a keyboard move) selects an option with an addon.
  const focusAddonOf = useRef<T | null>(null);

  useEffect(() => {
    if (focusAddonOf.current !== value) return;
    focusAddonOf.current = null;
    const input = rootRef.current?.querySelector<HTMLInputElement>(
      `[data-choice-addon="${CSS.escape(value)}"] input:not(:disabled)`,
    );
    input?.focus();
    input?.select();
  }, [value]);

  return (
    <fieldset
      ref={rootRef}
      disabled={disabled}
      aria-describedby={[helpId, errorId].filter(Boolean).join(" ") || undefined}
      className={cn("group/choices min-w-0", className)}
    >
      <legend className="text-sm font-medium leading-none">{legend}</legend>
      {help ? (
        <p
          id={helpId}
          className="mt-1 text-pretty text-[0.8125rem] leading-5 text-muted-foreground"
        >
          {help}
        </p>
      ) : null}

      <div
        className={cn(
          "mt-2 grid gap-2",
          disabled && "opacity-55",
        )}
      >
        {options.map((option) => {
          const id = `${baseId}-${option.value}`;
          const checked = option.value === value;
          return (
            <div
              key={option.value}
              data-checked={checked || undefined}
              onClick={(e) => {
                if (disabled || checked) return;
                const fromAddon = (e.target as HTMLElement).closest(
                  "[data-choice-addon]",
                );
                if (option.addon && !fromAddon) {
                  focusAddonOf.current = option.value;
                }
                onChange(option.value);
              }}
              className={cn(
                "flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 rounded-md border bg-card px-3 py-2",
                "transition-colors duration-150",
                disabled
                  ? "cursor-not-allowed"
                  : "cursor-pointer hover:border-foreground/25",
                "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-background",
                checked &&
                  "border-primary/50 bg-brand-subtle hover:border-primary/60",
              )}
            >
              <input
                id={id}
                type="radio"
                name={name}
                value={option.value}
                checked={checked}
                onChange={() => onChange(option.value)}
                className="size-4 shrink-0 cursor-[inherit] accent-primary focus-visible:outline-none"
              />
              <label
                htmlFor={id}
                className="min-w-0 flex-1 cursor-[inherit] text-sm leading-5"
              >
                <span
                  className={cn(
                    checked && "font-medium text-brand-subtle-foreground",
                  )}
                >
                  {option.label}
                </span>
                {option.description ? (
                  <span className="mt-0.5 block text-[0.8125rem] text-muted-foreground">
                    {option.description}
                  </span>
                ) : null}
              </label>
              {option.addon ? (
                <div
                  data-choice-addon={option.value}
                  className={cn(
                    "ml-7 flex items-center gap-2 sm:ml-auto",
                    !checked && "pointer-events-none opacity-60",
                  )}
                >
                  {option.addon}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <FieldError id={errorId}>{error}</FieldError>
    </fieldset>
  );
}
