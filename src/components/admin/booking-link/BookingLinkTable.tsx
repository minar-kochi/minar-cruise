"use client";

import { trpc } from "@/app/_trpc/client";
import {
  ConfirmDialog,
  DangerButton,
  DataCell,
  DataRow,
  DataTable,
  EmptyState,
  ErrorState,
  MobileCard,
  StatusBadge,
  type DataColumn,
} from "@/components/admin/ui";
import { formatPaise } from "@/components/admin/booking/money";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { $Enums } from "@prisma/client";
import { dayKeyOfDateColumn, formatDayKey } from "@/lib/datetime";
import { Ban, Copy, ExternalLink, Link2, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import toast from "react-hot-toast";

type TStatusFilter = "ALL" | $Enums.BOOKING_LINK_STATUS;

const FILTERS: { value: TStatusFilter; label: string }[] = [
  { value: "ACTIVE", label: "Active" },
  { value: "PAID", label: "Paid" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "EXPIRED", label: "Expired" },
  { value: "ALL", label: "All" },
];

const EMPTY_COPY: Record<TStatusFilter, string> = {
  ACTIVE: "No links are waiting for payment.",
  PAID: "No link has been paid yet.",
  CANCELLED: "No links have been cancelled.",
  EXPIRED: "No links have expired.",
  ALL: "No booking links yet.",
};

const COLUMNS: DataColumn[] = [
  { key: "cruise", header: "Cruise" },
  { key: "customer", header: "Customer", hideBelow: "md" },
  { key: "payment", header: "Payment", hideBelow: "sm" },
  { key: "amount", header: "Quoted", align: "right", hideBelow: "sm" },
  { key: "status", header: "Status" },
  { key: "actions", header: "Actions", srOnly: true, className: "w-32" },
];

export default function BookingLinkTable() {
  const [status, setStatus] = useState<TStatusFilter>("ACTIVE");
  const [toCancel, setToCancel] = useState<{
    id: string;
    title: string;
    date: string;
  } | null>(null);
  // Separate from the row so the dialog's copy survives its closing animation.
  const [cancelOpen, setCancelOpen] = useState(false);

  const utils = trpc.useUtils();
  const {
    data,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    error,
    refetch,
    isRefetching,
  } = trpc.admin.bookingLink.list.useInfiniteQuery(
    { limit: 20, status },
    { getNextPageParam: (last) => last.nextCursor },
  );

  const { mutateAsync: cancel } = trpc.admin.bookingLink.cancel.useMutation({
    onSuccess() {
      utils.admin.bookingLink.list.invalidate();
      toast.success("Link cancelled.");
    },
    onError(e) {
      toast.error(e.message, { duration: 6000 });
    },
  });

  // Formatted once, rendered twice: table rows and phone cards.
  const rows = (data?.pages.flatMap((p) => p.items) ?? []).map((row) => ({
    ...row,
    date: formatDayKey(dayKeyOfDateColumn(row.scheduleDay), "dateLongWeekday"),
    title: row.Package?.title ?? "Untitled package",
    payment:
      row.paymentType === "ADVANCE"
        ? `Advance ${row.advancePercent}%`
        : "Full payment",
    quoted: row.quotedTotalPaise ? formatPaise(row.quotedTotalPaise) : null,
    customer: [row.prefillName, row.prefillPhone].filter(Boolean).join(" · "),
  }));

  function askCancel(row: { id: string; title: string; date: string }) {
    setToCancel({ id: row.id, title: row.title, date: row.date });
    setCancelOpen(true);
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied.");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  }

  return (
    <>
      <DataTable
        caption="Booking links"
        columns={COLUMNS}
        cards={rows.map((row) => (
          <MobileCard
            key={row.id}
            title={row.title}
            meta={[row.date, row.customer || "No customer set", row.payment]}
            status={<StatusBadge status={row.effectiveStatus} />}
            value={row.quoted ?? undefined}
            actions={
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Copy the link for ${row.title} on ${row.date}`}
                  onClick={() => copy(row.url)}
                >
                  <Copy className="mr-1.5 size-4" aria-hidden />
                  Copy link
                </Button>
                {row.status === "ACTIVE" ? (
                  <DangerButton
                    type="button"
                    size="sm"
                    aria-label={`Cancel the link for ${row.title} on ${row.date}`}
                    onClick={() => askCancel(row)}
                  >
                    <Ban className="mr-1.5 size-4" aria-hidden />
                    Cancel
                  </DangerButton>
                ) : row.bookingId && row.scheduleId ? (
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={`/admin/booking/view/${row.scheduleId}`}
                      aria-label={`View the booking for ${row.title} on ${row.date}`}
                    >
                      <ExternalLink className="mr-1.5 size-4" aria-hidden />
                      View booking
                    </Link>
                  </Button>
                ) : null}
              </>
            }
          />
        ))}
        isLoading={isLoading}
        error={
          error && !data ? (
            <ErrorState
              title="Couldn't load booking links"
              description={error.message}
              onRetry={() => refetch()}
              retrying={isRefetching}
            />
          ) : undefined
        }
        isEmpty={rows.length === 0}
        empty={
          <EmptyState
            icon={Link2}
            title={EMPTY_COPY[status]}
            description="Generate a link after a booking call and share it with the customer."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href="/admin/booking-links/new">
                  <Plus className="mr-1.5 size-4" aria-hidden />
                  Generate link
                </Link>
              </Button>
            }
          />
        }
        toolbar={
          // One swipeable row on phones, bled to the frame's edges, never a
          // wrapped second line; the clipped last chip says "there is more".
          <div
            role="group"
            aria-label="Filter by status"
            className="-mx-3 flex min-w-0 flex-1 snap-x gap-1 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] md:mx-0 md:flex-none md:px-0 [&::-webkit-scrollbar]:hidden"
          >
            {FILTERS.map((f) => {
              const on = status === f.value;
              return (
                <Button
                  key={f.value}
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-pressed={on}
                  onClick={() => setStatus(f.value)}
                  className={cn(
                    "h-10 shrink-0 snap-start transition-colors duration-150 md:h-8",
                    on &&
                      "bg-brand-subtle font-medium text-brand-subtle-foreground hover:bg-brand-subtle hover:text-brand-subtle-foreground",
                  )}
                >
                  {f.label}
                </Button>
              );
            })}
          </div>
        }
        footer={
          hasNextPage ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isFetchingNextPage}
              onClick={() => fetchNextPage()}
            >
              {isFetchingNextPage ? (
                <>
                  <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                  Loading more
                </>
              ) : (
                "Load more"
              )}
            </Button>
          ) : undefined
        }
      >
        {rows.map((row) => {
          const { date, title, payment, quoted, customer } = row;
          return (
            <DataRow key={row.id}>
              <DataCell className="min-w-[11rem]">
                <span className="block font-medium">{title}</span>
                <span className="block text-xs text-muted-foreground">
                  {date}
                </span>
                {/* Stands in for the columns hidden at this width. */}
                <span className="block text-xs tabular-nums text-muted-foreground sm:hidden">
                  {payment}
                  {quoted ? `, ${quoted}` : ""}
                </span>
                {customer ? (
                  <span className="block text-xs text-muted-foreground md:hidden">
                    {customer}
                  </span>
                ) : null}
              </DataCell>

              <DataCell hideBelow="md">
                {row.prefillName || row.prefillPhone ? (
                  <>
                    <span className="block">
                      {row.prefillName || "No name"}
                    </span>
                    <span className="block text-xs tabular-nums text-muted-foreground">
                      {row.prefillPhone || row.prefillEmail || ""}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Not set</span>
                )}
              </DataCell>

              <DataCell hideBelow="sm" className="whitespace-nowrap">
                {payment}
              </DataCell>

              <DataCell numeric hideBelow="sm">
                {quoted ?? (
                  <span className="text-muted-foreground">Not quoted</span>
                )}
              </DataCell>

              <DataCell>
                {/* Server-derived with the same `now` as the filter: a lapsed
                    ACTIVE link reads Expired and is listed under Expired. */}
                <StatusBadge status={row.effectiveStatus} />
              </DataCell>

              <DataCell align="right" className="py-1">
                <div className="flex items-center justify-end gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    title="Copy link"
                    aria-label={`Copy the link for ${title} on ${date}`}
                    onClick={() => copy(row.url)}
                  >
                    <Copy className="size-4" aria-hidden />
                  </Button>

                  {row.bookingId && row.scheduleId ? (
                    <Button
                      asChild
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      title="View booking"
                    >
                      <Link
                        href={`/admin/booking/view/${row.scheduleId}`}
                        aria-label={`View the booking for ${title} on ${date}`}
                      >
                        <ExternalLink className="size-4" aria-hidden />
                      </Link>
                    </Button>
                  ) : null}

                  {/* Keyed on the STORED status, as before this screen showed an
                      effective one: a lapsed link is still ACTIVE in the
                      database, the server still accepts its cancel, and an
                      operator may want it recorded as cancelled. */}
                  {row.status === "ACTIVE" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 text-danger hover:bg-danger-subtle hover:text-danger"
                      title="Cancel link"
                      aria-label={`Cancel the link for ${title} on ${date}`}
                      onClick={() => askCancel(row)}
                    >
                      <Ban className="size-4" aria-hidden />
                    </Button>
                  ) : null}
                </div>
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={
          toCancel
            ? `Cancel the link for ${toCancel.title} on ${toCancel.date}?`
            : "Cancel this link?"
        }
        description="The customer can no longer pay with it, and it cannot be reopened. Generate a new link if they still want to book."
        confirmLabel="Cancel link"
        pendingLabel="Cancelling"
        cancelLabel="Keep link"
        onConfirm={() => (toCancel ? cancel({ id: toCancel.id }) : undefined)}
      />
    </>
  );
}
