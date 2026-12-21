// Server-safe on purpose: a server page can render <EmptyState icon={Package} />.
// (A "use client" boundary here would reject the icon component as a prop.)
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { AlertTriangle, RotateCw, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Nothing to show yet. Say what would appear here and how to make it appear,
 * with the action that does it. Not "No data".
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // 32px tall padding: an empty list says so and offers the fix without
        // becoming the biggest thing on the screen.
        "flex flex-col items-center px-4 py-8 text-center",
        className,
      )}
    >
      {Icon ? (
        <span className="mb-2.5 grid size-9 place-items-center rounded-full bg-muted text-muted-foreground">
          <Icon className="size-5" aria-hidden />
        </span>
      ) : null}
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-pretty text-sm text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/**
 * A query failed. Show the server's message and a retry, in place of the
 * content that failed, never as a toast alone.
 */
export function ErrorState({
  title = "Couldn't load this",
  description,
  onRetry,
  retrying = false,
  className,
}: {
  title?: ReactNode;
  /** Usually `error.message` from the tRPC query. */
  description?: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center px-4 py-8 text-center",
        className,
      )}
    >
      <span className="mb-2.5 grid size-9 place-items-center rounded-full bg-danger-subtle text-danger">
        <AlertTriangle className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {description ? (
        <p className="mt-1 max-w-md text-pretty text-sm text-muted-foreground">
          {description}
        </p>
      ) : null}
      {onRetry ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={onRetry}
          disabled={retrying}
        >
          <RotateCw
            className={cn("mr-1.5 size-3.5", retrying && "animate-spin")}
            aria-hidden
          />
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Placeholder in the shape of one or more AdminSections of form rows. Use it
 * instead of a centred spinner while a form's data loads.
 */
export function SectionSkeleton({
  sections = 1,
  rows = 3,
  className,
}: {
  sections?: number;
  rows?: number;
  className?: string;
}) {
  return (
    <div className={cn("space-y-4", className)} aria-busy="true">
      <span className="sr-only">Loading</span>
      {Array.from({ length: sections }, (_, s) => (
        <div key={s} className="rounded-lg border bg-card p-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-2 h-4 w-full max-w-md" />
          <div className="mt-4 space-y-2">
            {Array.from({ length: rows }, (_, r) => (
              <Skeleton key={r} className="h-10 w-full" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
