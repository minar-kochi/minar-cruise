import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type Tone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground border-border",
  brand: "bg-brand-subtle text-brand-subtle-foreground border-primary/25",
  success: "bg-success-subtle text-success-text border-success/25",
  warning: "bg-warning-subtle text-warning-text border-warning/30",
  danger: "bg-danger-subtle text-danger border-danger/25",
  info: "bg-info-subtle text-info-text border-info/25",
};

/**
 * The single source of truth for how a status reads in the admin. Keys are the
 * Prisma enum values, so `status={booking.status}` needs no mapping at the call
 * site. Colour is never the only signal: the label always says it.
 */
export const STATUS_META = {
  // BOOKING_STATUS
  RESERVED: { label: "Reserved", tone: "warning" },
  CONFIRMED: { label: "Confirmed", tone: "success" },
  EXPIRED: { label: "Expired", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
  ADMIN_HOLD: { label: "Admin hold", tone: "info" },
  // SCHEDULE_STATUS
  AVAILABLE: { label: "Available", tone: "success" },
  EXCLUSIVE: { label: "Exclusive", tone: "brand" },
  BLOCKED: { label: "Closed", tone: "danger" },
  MAINTENANCE: { label: "Maintenance", tone: "warning" },
  // BOOKING_LINK_STATUS (EXPIRED and CANCELLED shared above)
  ACTIVE: { label: "Active", tone: "info" },
  PAID: { label: "Paid", tone: "success" },
  // Abandoned-checkout follow-up (Admin > Leads): the queue a lead sits in
  TO_CALL: { label: "To call", tone: "warning" },
  CALL_LATER: { label: "Call later", tone: "info" },
  BOOKED: { label: "Booked", tone: "success" },
  CLOSED: { label: "Closed", tone: "neutral" },
  // Customer profiles (Admin > Customers)
  DROPPED: { label: "Never booked", tone: "warning" },
  SAILED: { label: "Customer", tone: "success" },
  REPEAT: { label: "Repeat customer", tone: "brand" },
  UPCOMING: { label: "Trip booked", tone: "info" },
  // Package / page visibility
  VISIBLE: { label: "Visible", tone: "success" },
  HIDDEN: { label: "Hidden", tone: "neutral" },
} as const satisfies Record<string, { label: string; tone: Tone }>;

export type StatusKey = keyof typeof STATUS_META;

const BASE =
  "inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-xs font-medium leading-none";

/** A coloured tag for anything that is not one of the statuses above (payment mode, category...). */
export function ToneBadge({
  tone = "neutral",
  icon,
  className,
  children,
}: {
  tone?: Tone;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn(BASE, TONE_CLASS[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: StatusKey;
  /** Override the default label (e.g. "Closed 14:00-16:00"). The tone stays. */
  label?: ReactNode;
  className?: string;
}) {
  const meta = STATUS_META[status];
  return (
    <ToneBadge tone={meta.tone} className={className}>
      {label ?? meta.label}
    </ToneBadge>
  );
}
