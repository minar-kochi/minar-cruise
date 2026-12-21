/**
 * Display-only wording shared by the generate form, its summary and the
 * result panel, so the three never describe the same link differently.
 * No pricing or expiry logic lives here: the server decides those.
 */

/** The expiry presets offered on the form. All inside the validator's 1..720. */
export const EXPIRY_CHOICES = [
  { hours: 24, label: "1 day" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days" },
] as const;

export function expiryChoiceLabel(hours: number): string {
  const preset = EXPIRY_CHOICES.find((c) => c.hours === hours);
  if (preset) return `Expires ${preset.label} after sending`;
  return `Expires ${hours} ${hours === 1 ? "hour" : "hours"} after sending`;
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** "2 adults, 1 child, 1 infant". */
export function describeGuests(adults: number, children: number, babies: number) {
  return [
    adults ? plural(adults, "adult", "adults") : null,
    children ? plural(children, "child", "children") : null,
    babies ? plural(babies, "infant", "infants") : null,
  ]
    .filter(Boolean)
    .join(", ");
}

const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "in 3 days", "in 5 hours", "in 40 minutes": how long the link has left. */
export function relativeFromNow(target: Date, now: Date = new Date()): string {
  const minutes = Math.round((target.getTime() - now.getTime()) / 60_000);
  if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 48) return RELATIVE.format(hours, "hour");
  return RELATIVE.format(Math.round(hours / 24), "day");
}

/** A first name to greet the customer with, or null. */
export function firstName(fullName?: string | null): string | null {
  const first = fullName?.trim().split(/\s+/)[0];
  return first ? first : null;
}
