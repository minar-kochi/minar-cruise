"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminDialog,
  ErrorState,
  StatusBadge,
  ToneBadge,
} from "@/components/admin/ui";
import { formatPaise } from "@/components/admin/booking/money";
import { Skeleton } from "@/components/ui/skeleton";
import { formatIstDate, formatIstRange, formatIstTime } from "@/lib/datetime";
import { CATEGORY_LABEL } from "./customerFilters";

const BOOKING_LABEL = {
  CONFIRMED: "Paid",
  RESERVED: "Did not pay",
  EXPIRED: "Did not pay",
  CANCELLED: "Cancelled",
  ADMIN_HOLD: "Admin hold",
} as const;

/** Everything we know about one person, across all their records. */
export function PersonDialog({
  personKey,
  open,
  onOpenChange,
}: {
  personKey: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, isLoading, error, refetch, isRefetching } = trpc.admin.people.get.useQuery(
    { key: personKey ?? "" },
    { enabled: open && !!personKey },
  );
  const p = data?.person;
  const now = new Date();

  return (
    <AdminDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={p?.name ?? "Customer"}
      description={
        p
          ? `${p.userIds.length} record${p.userIds.length === 1 ? "" : "s"} combined by phone and email.`
          : undefined
      }
    >
      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : error ? (
        <ErrorState
          title="Couldn't load this person"
          description={error.message}
          onRetry={() => refetch()}
          retrying={isRefetching}
        />
      ) : p && data ? (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={p.segment} />
            {p.onCallList ? <ToneBadge tone="info">On the call list</ToneBadge> : null}
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-muted-foreground">Phone</dt>
            <dd className="tabular-nums">{p.phones.join(", ") || "None given"}</dd>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="break-all">{p.emails.join(", ") || "None given"}</dd>
            <dt className="text-muted-foreground">Trips</dt>
            <dd>
              {p.trips} sailed{p.nextSailAt ? `, next on ${formatIstDate(p.nextSailAt, "dateLongWeekday")}` : ""}
            </dd>
            <dt className="text-muted-foreground">Guests</dt>
            <dd>
              {p.guests} in total, up to {p.maxParty} at once
              {p.hasChildren ? ", with children" : ""}
            </dd>
            <dt className="text-muted-foreground">Spent</dt>
            <dd className="tabular-nums">{formatPaise(p.spent * 100)}</dd>
            <dt className="text-muted-foreground">Cruises</dt>
            <dd>{p.categories.map((c) => CATEGORY_LABEL[c]).join(", ") || "None yet"}</dd>
            <dt className="text-muted-foreground">First seen</dt>
            <dd>{p.firstSeenAt ? formatIstDate(p.firstSeenAt, "dateLong") : "Unknown"}</dd>
            <dt className="text-muted-foreground">Unpaid attempts</dt>
            <dd>{p.abandonedCheckouts + p.bareAttempts}</dd>
          </dl>

          <section>
            <h3 className="mb-2 font-medium">Bookings and attempts</h3>
            {data.bookings.length === 0 ? (
              <p className="text-muted-foreground">
                Only tried the old checkout, so no cruise or date was saved
                {p.firstSeenAt ? ` (first tried ${formatIstDate(p.firstSeenAt, "dateLong")})` : ""}.
              </p>
            ) : (
              <ul className="divide-y rounded-md border">
                {data.bookings.map((b) => {
                  const unpaid =
                    b.status === "EXPIRED" ||
                    (b.status === "RESERVED" && b.holdExpiresAt && b.holdExpiresAt <= now);
                  const label =
                    b.status === "RESERVED" && !unpaid ? "Paying now" : BOOKING_LABEL[b.status];
                  return (
                    <li key={b.id} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <span className="block font-medium">
                          {b.schedule.Package?.title ?? "Cruise"}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {formatIstDate(b.schedule.startsAt, "dateLongWeekday")},{" "}
                          {formatIstRange(b.schedule.startsAt, b.schedule.endsAt)} ·{" "}
                          {b.numOfAdults + b.numOfChildren + b.numOfBaby} guests
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          Started {formatIstDate(b.createdAt, "dateLong")}, {formatIstTime(b.createdAt)}
                          {b.leadNote ? ` · Note: ${b.leadNote}` : ""}
                        </span>
                      </div>
                      <div className="shrink-0 text-right">
                        <ToneBadge tone={b.status === "CONFIRMED" ? "success" : unpaid ? "warning" : "neutral"}>
                          {label}
                        </ToneBadge>
                        {b.payment ? (
                          <span className="mt-1 block text-xs tabular-nums text-muted-foreground">
                            {formatPaise(b.payment.totalAmount * 100)}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {data.entries.length > 0 ? (
            <section>
              <h3 className="mb-2 font-medium">Call list history</h3>
              <ul className="divide-y rounded-md border">
                {data.entries.map((e) => (
                  <li key={e.id} className="px-3 py-2">
                    <span className="block">{e.reason ?? "Added from Customers"}</span>
                    <span className="block text-xs text-muted-foreground">
                      Added {formatIstDate(e.createdAt, "dateLong")} · {e.callAttempts} call
                      {e.callAttempts === 1 ? "" : "s"}
                      {e.leadNote ? ` · ${e.leadNote}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </AdminDialog>
  );
}
