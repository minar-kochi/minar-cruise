import { formatIstMinutes, returnsNextIstDay } from "@/lib/datetime";
import type { ReactNode } from "react";

/**
 * The facts a confirm dialog repeats back before a schedule write: what, when,
 * which day. A definition list, so the operator reads values, not a sentence
 * with the values buried in it.
 */
export function SailingSummary({
  rows,
}: {
  rows: { label: string; value: ReactNode }[];
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-md bg-muted px-3 py-2.5">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 font-medium tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** `"6:30 PM"`, `"12:30 AM (next day)"`, or "Not set". */
export function formatDraftTime(
  minutes: number | null,
  startMinutes?: number | null,
): string {
  if (minutes == null) return "Not set";
  const nextDay =
    startMinutes != null && returnsNextIstDay(startMinutes, minutes);
  return `${formatIstMinutes(minutes)}${nextDay ? " (next day)" : ""}`;
}
