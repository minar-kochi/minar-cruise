import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Slot } from "@radix-ui/react-slot";
import { AlertCircle } from "lucide-react";
import type { ReactNode } from "react";

/** Inline error under one control. Renders nothing when there is no message. */
export function FieldError({
  id,
  children,
  className,
}: {
  id?: string;
  children?: ReactNode;
  className?: string;
}) {
  if (!children) return null;
  return (
    <p
      id={id}
      className={cn(
        "mt-1 flex items-start gap-1.5 text-[0.8125rem] leading-5 text-danger",
        className,
      )}
    >
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * Form-level error (validation that spans fields, or a server refusal the
 * operator must read before retrying). Announced to screen readers.
 */
export function FormError({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  if (!children) return null;
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-2 rounded-md border border-danger/25 bg-danger-subtle px-3 py-2 text-sm text-danger",
        className,
      )}
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export type FormFieldProps = {
  /** Becomes the control's `id` and the label's `htmlFor`. */
  id: string;
  label: ReactNode;
  /** Persistent guidance under the control. Keep it to one or two lines. */
  help?: ReactNode;
  /** Validation message. Its presence also sets aria-invalid on the control. */
  error?: ReactNode;
  /** Adds a quiet "Optional" marker. Required is the default and is not marked. */
  optional?: boolean;
  /**
   * Attached to the front of the control, read before the value: "₹",
   * "/package/". The control keeps its id; the prefix is aria-hidden, so put
   * the unit in the label too when it matters ("Adult price (₹)").
   */
  prefix?: ReactNode;
  /** Rendered after the control on the same line (units such as "hours", "minutes"). */
  suffix?: ReactNode;
  className?: string;
  /**
   * EXACTLY ONE control element (Input, Textarea, SelectTrigger...). It receives
   * id / aria-describedby / aria-invalid through a Slot. With react-hook-form's
   * Controller, put the FormField INSIDE `render`, not around <Controller>.
   */
  children: ReactNode;
};

/** Label above, control, help, error below. The only field layout in the admin. */
export function FormField({
  id,
  label,
  help,
  error,
  optional,
  prefix,
  suffix,
  className,
  children,
}: FormFieldProps) {
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(" ") || undefined;

  const control = (
    <Slot
      id={id}
      aria-describedby={describedBy}
      aria-invalid={error ? true : undefined}
      className={cn(
        // Joined to the prefix: square left corners, full width of the row.
        prefix && "min-w-0 flex-1 rounded-l-none",
        error &&
          "border-destructive focus-visible:ring-destructive aria-[invalid=true]:border-destructive",
      )}
    >
      {children}
    </Slot>
  );

  const withPrefix = prefix ? (
    <div className="flex min-w-0 flex-1">
      <span
        aria-hidden
        className="inline-flex h-10 shrink-0 select-none items-center rounded-l-md border border-r-0 border-input bg-muted px-2.5 text-sm text-muted-foreground"
      >
        {prefix}
      </span>
      {control}
    </div>
  ) : (
    control
  );

  return (
    <div className={cn("min-w-0", className)}>
      <Label htmlFor={id} className="flex items-baseline gap-2">
        {label}
        {optional ? (
          <span className="text-xs font-normal text-muted-foreground">
            Optional
          </span>
        ) : null}
      </Label>
      <div className="mt-1.5">
        {suffix ? (
          <div className="flex items-center gap-2">
            {withPrefix}
            <span className="shrink-0 text-sm text-muted-foreground">
              {suffix}
            </span>
          </div>
        ) : (
          withPrefix
        )}
      </div>
      {help ? (
        <p
          id={helpId}
          className="mt-1 text-pretty text-[0.8125rem] leading-5 text-muted-foreground"
        >
          {help}
        </p>
      ) : null}
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  );
}
