// Server-safe: no hooks.
import { cn } from "@/lib/utils";
import { AlertTriangle, Info, OctagonAlert } from "lucide-react";
import type { ReactNode } from "react";

export type NoticeTone = "info" | "warning" | "danger";

const TONE: Record<NoticeTone, { box: string; icon: typeof Info }> = {
  info: { box: "border-info/25 bg-info-subtle text-info-text", icon: Info },
  warning: {
    box: "border-warning/30 bg-warning-subtle text-warning-text",
    icon: AlertTriangle,
  },
  danger: {
    box: "border-danger/25 bg-danger-subtle text-danger",
    icon: OctagonAlert,
  },
};

/**
 * An inline message about the thing it sits next to: "this link expires
 * before the sailing", "no cover image yet". Tinted, one line of icon + text,
 * an optional small action on the right. Not for form errors (FormError) and
 * not for transient results (toast).
 *
 * Static by default. Pass `live` when it appears in response to input, so a
 * screen reader hears it once (polite; "danger" is assertive).
 */
export function Notice({
  tone = "info",
  title,
  children,
  action,
  live = false,
  className,
}: {
  tone?: NoticeTone;
  /** Optional bold lead-in on the first line. */
  title?: ReactNode;
  children?: ReactNode;
  /** A small button or link (size="sm"), right-aligned from `sm`. */
  action?: ReactNode;
  live?: boolean;
  className?: string;
}) {
  const { box, icon: Icon } = TONE[tone];
  return (
    <div
      role={live ? (tone === "danger" ? "alert" : "status") : undefined}
      className={cn(
        "flex flex-wrap items-start gap-x-2.5 gap-y-2 rounded-md border px-3 py-2 text-sm",
        box,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 text-pretty leading-5">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? (
          <div className={cn(title && "mt-0.5")}>{children}</div>
        ) : null}
      </div>
      {action ? (
        <div className="ml-[1.625rem] shrink-0 sm:ml-0 sm:self-center">{action}</div>
      ) : null}
    </div>
  );
}
