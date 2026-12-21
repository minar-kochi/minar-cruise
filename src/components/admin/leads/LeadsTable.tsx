"use client";

import { trpc } from "@/app/_trpc/client";
import {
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useVirtualRows } from "@/components/admin/ui/useVirtualRows";
import { useMediaQuery } from "@/hooks/use-media-query";
import { telLink, whatsAppLink } from "@/lib/helpers/contactLinks";
import { formatIstDate, formatIstRange, formatIstTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import type { AppRouter } from "@/server/routers";
import type { inferRouterOutputs } from "@trpc/server";
import { $Enums } from "@prisma/client";
import { keepPreviousData } from "@tanstack/react-query";
import {
  Loader2,
  MessageCircle,
  NotebookPen,
  Phone,
  PhoneCall,
} from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import {
  LeadFollowUpDialog,
  type TLeadForDialog,
  type TSavedLead,
} from "./LeadFollowUpDialog";

type TFilter = "TO_CALL" | "CALL_LATER" | "BOOKED" | "CLOSED" | "ALL";

const FILTERS: { value: TFilter; label: string }[] = [
  { value: "TO_CALL", label: "To call" },
  { value: "CALL_LATER", label: "Call later" },
  { value: "BOOKED", label: "Booked" },
  { value: "CLOSED", label: "Closed" },
  { value: "ALL", label: "All" },
];

type TKind = "ALL" | "CHECKOUT" | "CALL_LIST";
const KINDS: { value: TKind; label: string }[] = [
  { value: "ALL", label: "All leads" },
  { value: "CHECKOUT", label: "Abandoned checkouts" },
  { value: "CALL_LIST", label: "Added from Customers" },
];

const EMPTY_COPY: Record<TFilter, string> = {
  TO_CALL: "Nobody is waiting for a call right now.",
  CALL_LATER: "No call-backs are scheduled.",
  BOOKED: "No abandoned checkout has turned into a booking yet.",
  CLOSED: "No leads have been closed.",
  ALL: "No abandoned checkouts yet.",
};

/** What the last logged call said, under the badge. */
const LAST_OUTCOME: Record<$Enums.LEAD_STATUS, string> = {
  UNREACHABLE: "No answer",
  CONTACTED: "Spoke to them",
  CONVERTED: "Marked booked",
  NOT_INTERESTED: "Not interested",
  GAVE_UP: "Gave up, no response",
};

const COLUMNS: DataColumn[] = [
  { key: "customer", header: "Customer" },
  { key: "cruise", header: "Cruise", hideBelow: "md" },
  { key: "party", header: "Party", align: "right", hideBelow: "sm" },
  { key: "what", header: "What happened", hideBelow: "lg" },
  { key: "status", header: "Follow-up" },
  { key: "actions", header: "Actions", srOnly: true, className: "w-32" },
];

const PAGE_SIZE = 20;

type TLeadItem = inferRouterOutputs<AppRouter>["admin"]["leads"]["list"]["items"][number];
type TLeadView = ReturnType<typeof toView>;

function partyLabel(a: number, c: number, b: number) {
  return [
    `${a} adult${a === 1 ? "" : "s"}`,
    c ? `${c} child${c === 1 ? "" : "ren"}` : null,
    b ? `${b} infant${b === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The queue a lead belongs in. Mirrors `leadState` in db/data/dto/leads.ts. */
function stateOf(
  r: { bookedLater: boolean; leadStatus: $Enums.LEAD_STATUS | null; followUpAt: Date | null },
  now: Date,
): TLeadItem["state"] {
  if (r.bookedLater || r.leadStatus === "CONVERTED") return "BOOKED";
  if (r.leadStatus === "NOT_INTERESTED" || r.leadStatus === "GAVE_UP") return "CLOSED";
  if (r.followUpAt && r.followUpAt > now) return "CALL_LATER";
  return "TO_CALL";
}

/** Every display string for one row, worked out once per data change. */
function toView(row: TLeadItem) {
  const fromCustomers = row.kind === "CALL_LIST";
  const cruise = fromCustomers
    ? row.source === "PAST_CUSTOMER"
      ? "Past customer"
      : "Tried to book before"
    : (row.packageTitle ?? "Cruise");
  const sailing = fromCustomers
    ? (row.reason ?? "Added from Customers")
    : `${formatIstDate(row.startsAt, "dateLongWeekday")}, ${formatIstRange(row.startsAt, row.endsAt)}`;
  const abandonedAt = fromCustomers
    ? row.createdAt
    : (row.holdReleasedAt ?? row.holdExpiresAt ?? row.createdAt);
  const what = fromCustomers
    ? "Added from Customers"
    : row.checkoutFailureReason
      ? `Payment failed: ${row.checkoutFailureReason}`
      : row.holdReleasedAt
        ? "Closed the payment window"
        : "Left before paying";
  const lastOutcome = row.leadStatus ? LAST_OUTCOME[row.leadStatus] : undefined;
  const calls =
    row.callAttempts > 0
      ? `${row.callAttempts} call${row.callAttempts === 1 ? "" : "s"}`
      : undefined;
  return {
    row,
    id: row.id,
    name: row.name,
    state: row.state,
    fromCustomers,
    cruise,
    sailing,
    what,
    when: `${formatIstDate(abandonedAt, "dateLong")}, ${formatIstTime(abandonedAt)}`,
    party: fromCustomers ? "" : partyLabel(row.numOfAdults, row.numOfChildren, row.numOfBaby),
    quoted: row.quotedTotalPaise ? formatPaise(row.quotedTotalPaise) : null,
    contact: [row.contact, row.email].filter(Boolean).join(" · "),
    tel: telLink(row.contact),
    whatsApp: whatsAppLink(
      row.contact,
      fromCustomers
        ? row.source === "PAST_CUSTOMER"
          ? `Hi ${row.name}, this is Minar Cruise. Thank you for sailing with us before. Would you like to hear about our upcoming cruises?`
          : `Hi ${row.name}, this is Minar Cruise. You were looking at a cruise with us. Can we help you plan one?`
        : `Hi ${row.name}, this is Minar Cruise. You were booking the ${cruise} on ${formatIstDate(row.startsAt, "dateLong")} but the payment did not go through. Can we help you finish the booking?`,
    ),
    outcome: [lastOutcome, calls].filter(Boolean).join(", "),
    // A call-back that has come due is back in To call; say since when.
    callBack: row.followUpAt
      ? row.state === "CALL_LATER"
        ? `Call again ${formatIstDate(row.followUpAt, "dateLongWeekday")}, ${formatIstTime(row.followUpAt)}`
        : row.state === "TO_CALL"
          ? `Call-back due since ${formatIstDate(row.followUpAt, "dateLong")}, ${formatIstTime(row.followUpAt)}`
          : undefined
      : undefined,
  };
}

type TOnLog = (row: TLeadItem) => void;
type TMeasure = (el: Element | null) => void;

/**
 * Memoised, and handed one stable callback, so opening the dialog or loading
 * another page does not re-render (or re-format) the rows already on screen.
 */
const LeadTableRow = memo(function LeadTableRow({
  v,
  onLog,
  index,
  measure,
}: {
  v: TLeadView;
  onLog: TOnLog;
  index: number;
  measure: TMeasure;
}) {
  return (
    <DataRow ref={measure} data-index={index}>
      <DataCell className="min-w-[11rem]">
        <span className="block font-medium">{v.name}</span>
        {v.contact ? (
          <span className="block text-xs tabular-nums text-muted-foreground">{v.contact}</span>
        ) : null}
        {/* Stands in for the columns hidden at this width. */}
        <span className="block text-xs text-muted-foreground md:hidden">
          {v.cruise}, {v.sailing}
        </span>
        <span className="block text-xs tabular-nums text-muted-foreground sm:hidden">
          {v.party}
          {v.quoted ? `, ${v.quoted}` : ""}
        </span>
        <span className="block text-xs text-muted-foreground lg:hidden">
          {v.what}, {v.when}
        </span>
      </DataCell>

      <DataCell hideBelow="md">
        <span className="block">{v.cruise}</span>
        <span className="block text-xs text-muted-foreground">{v.sailing}</span>
      </DataCell>

      <DataCell numeric hideBelow="sm">
        {v.fromCustomers ? (
          <span className="text-muted-foreground">None yet</span>
        ) : (
          <>
            <span className="block whitespace-nowrap">{v.party}</span>
            <span className="block text-xs text-muted-foreground">{v.quoted ?? "Not quoted"}</span>
          </>
        )}
      </DataCell>

      <DataCell hideBelow="lg">
        <span className="block">{v.what}</span>
        <span className="block text-xs text-muted-foreground">
          {v.when}
          {v.row.viaBookingLink ? ", from a booking link" : ""}
        </span>
      </DataCell>

      <DataCell>
        <StatusBadge status={v.state} />
        {v.state === "BOOKED" && v.row.bookedLater ? (
          <span className="mt-1 block text-xs text-muted-foreground">Paid on a later booking</span>
        ) : null}
        {v.callBack ? (
          <span
            className={cn(
              "mt-1 block text-xs",
              v.state === "TO_CALL" ? "font-medium text-warning-text" : "text-muted-foreground",
            )}
          >
            {v.callBack}
          </span>
        ) : null}
        {v.outcome ? (
          <span className="mt-1 block text-xs text-muted-foreground">{v.outcome}</span>
        ) : null}
        {v.row.leadNote ? (
          <span
            className="mt-1 block max-w-[16rem] truncate text-xs text-muted-foreground"
            title={v.row.leadNote}
          >
            {v.row.leadNote}
          </span>
        ) : null}
      </DataCell>

      <DataCell align="right" className="py-1">
        <div className="flex items-center justify-end gap-0.5">
          {v.tel ? (
            <Button asChild variant="ghost" size="icon" className="size-8" title="Call">
              <a href={v.tel} aria-label={`Call ${v.name}`}>
                <Phone className="size-4" aria-hidden />
              </a>
            </Button>
          ) : null}
          {v.whatsApp ? (
            <Button asChild variant="ghost" size="icon" className="size-8" title="WhatsApp">
              <a
                href={v.whatsApp}
                target="_blank"
                rel="noreferrer"
                aria-label={`Message ${v.name} on WhatsApp (opens in a new tab)`}
              >
                <MessageCircle className="size-4" aria-hidden />
              </a>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            title="Log call"
            aria-label={`Log a call with ${v.name}`}
            onClick={() => onLog(v.row)}
          >
            <NotebookPen className="size-4" aria-hidden />
          </Button>
        </div>
      </DataCell>
    </DataRow>
  );
});

const LeadCard = memo(function LeadCard({
  v,
  onLog,
  index,
  measure,
}: {
  v: TLeadView;
  onLog: TOnLog;
  index: number;
  measure: TMeasure;
}) {
  return (
    <MobileCard
      ref={measure}
      index={index}
      title={v.name}
      meta={[
        v.contact || "No contact details",
        `${v.cruise}, ${v.sailing}`,
        v.callBack || v.outcome || `${v.what}, ${v.when}`,
      ]}
      status={<StatusBadge status={v.state} />}
      value={v.quoted ?? undefined}
      actions={
        <>
          {v.tel ? (
            <Button asChild variant="outline" size="sm">
              <a href={v.tel} aria-label={`Call ${v.name}`}>
                <Phone className="mr-1.5 size-4" aria-hidden />
                Call
              </a>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Log a call with ${v.name}`}
            onClick={() => onLog(v.row)}
          >
            <NotebookPen className="mr-1.5 size-4" aria-hidden />
            Log call
          </Button>
        </>
      }
    />
  );
});

export default function LeadsTable() {
  const [filter, setFilter] = useState<TFilter>("TO_CALL");
  const [kind, setKind] = useState<TKind>("ALL");
  const [editing, setEditing] = useState<TLeadForDialog | null>(null);
  // Separate from the row so the dialog's copy survives its closing animation.
  const [editOpen, setEditOpen] = useState(false);

  // Render ONE layout. The table kit can show cards and rows together and hide
  // one with CSS, which puts every lead in the DOM twice.
  const isPhone = useMediaQuery("(max-width: 767px)", { initializeWithValue: false });

  const utils = trpc.useUtils();
  const input = useMemo(() => ({ limit: PAGE_SIZE, filter, kind }), [filter, kind]);
  const {
    data,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    error,
    refetch,
    isRefetching,
  } = trpc.admin.leads.list.useInfiniteQuery(input, {
    getNextPageParam: (last) => last.nextCursor,
    // Switching tabs keeps the old rows on screen until the new ones arrive.
    placeholderData: keepPreviousData,
    // Refetching an infinite list refetches every loaded page; not on each focus.
    staleTime: 30_000,
  });
  const { data: counts } = trpc.admin.leads.counts.useQuery(
    { kind },
    { placeholderData: keepPreviousData, staleTime: 30_000 },
  );

  const views = useMemo(
    () => (data?.pages.flatMap((p) => p.items) ?? []).map(toView),
    [data],
  );

  // Only the rows on screen are in the DOM, however many pages are loaded.
  const virtual = useVirtualRows({
    count: views.length,
    isPhone,
    estimate: isPhone ? 132 : 76,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  });

  const onLog = useCallback<TOnLog>((row) => {
    setEditing({
      id: row.id,
      kind: row.kind,
      name: row.name,
      leadStatus: row.leadStatus,
      leadNote: row.leadNote,
      callAttempts: row.callAttempts,
    });
    setEditOpen(true);
  }, []);

  /**
   * Patch the one row in place (or drop it from a queue it no longer belongs
   * in) instead of refetching every loaded page. Other tabs are only marked
   * stale, so they refetch when opened.
   */
  const onSaved = useCallback(
    (saved: TSavedLead) => {
      const now = new Date();
      utils.admin.leads.list.setInfiniteData(input, (old) => {
        if (!old) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            items: page.items.flatMap((item) => {
              if (item.id !== saved.id) return [item];
              const next = { ...item, ...saved };
              const state = stateOf(next, now);
              return filter === "ALL" || state === filter ? [{ ...next, state }] : [];
            }),
          })),
        };
      });
      void utils.admin.leads.list.invalidate(undefined, { refetchType: "none" });
    },
    [utils, input, filter],
  );

  return (
    <>
      <DataTable
        caption="Leads"
        columns={COLUMNS}
        scrollRef={virtual.scrollRef}
        cardsRef={virtual.cardsRef}
        cards={
          isPhone ? (
            <>
              {virtual.padTop > 0 ? <li aria-hidden style={{ height: virtual.padTop }} /> : null}
              {virtual.items.map((it) => (
                <LeadCard
                  key={views[it.index].id}
                  v={views[it.index]}
                  onLog={onLog}
                  index={it.index}
                  measure={virtual.measure}
                />
              ))}
              {virtual.padBottom > 0 ? (
                <li aria-hidden style={{ height: virtual.padBottom }} />
              ) : null}
            </>
          ) : (
            []
          )
        }
        isLoading={isLoading}
        error={
          error && !data ? (
            <ErrorState
              title="Couldn't load leads"
              description={error.message}
              onRetry={() => refetch()}
              retrying={isRefetching}
            />
          ) : undefined
        }
        isEmpty={views.length === 0}
        empty={
          <EmptyState
            icon={PhoneCall}
            title={EMPTY_COPY[filter]}
            description="A customer who fills in the booking form and leaves without paying shows up here, with their number and the cruise they picked."
          />
        }
        toolbar={
          <div className="flex w-full flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div
              role="group"
              aria-label="Filter by follow-up"
              className="-mx-3 flex min-w-0 flex-1 snap-x gap-1 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] md:mx-0 md:flex-none md:px-0 [&::-webkit-scrollbar]:hidden"
            >
              {FILTERS.map((f) => {
                const on = filter === f.value;
                const n = counts?.[f.value];
                return (
                  <Button
                    key={f.value}
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-pressed={on}
                    onClick={() => setFilter(f.value)}
                    className={cn(
                      "h-10 shrink-0 snap-start transition-colors duration-150 md:h-8",
                      on &&
                        "bg-brand-subtle font-medium text-brand-subtle-foreground hover:bg-brand-subtle hover:text-brand-subtle-foreground",
                    )}
                  >
                    {f.label}
                    {n !== undefined ? (
                      <span className="ml-1.5 tabular-nums text-muted-foreground">{n}</span>
                    ) : null}
                  </Button>
                );
              })}
            </div>
            <Select value={kind} onValueChange={(v) => setKind(v as TKind)}>
              <SelectTrigger className="w-full md:w-56" aria-label="Which leads">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((k) => (
                  <SelectItem key={k.value} value={k.value}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
        {isPhone ? null : (
          <>
            {virtual.padTop > 0 ? (
              <tr aria-hidden style={{ height: virtual.padTop }}>
                <td colSpan={COLUMNS.length} />
              </tr>
            ) : null}
            {virtual.items.map((it) => (
              <LeadTableRow
                key={views[it.index].id}
                v={views[it.index]}
                onLog={onLog}
                index={it.index}
                measure={virtual.measure}
              />
            ))}
            {virtual.padBottom > 0 ? (
              <tr aria-hidden style={{ height: virtual.padBottom }}>
                <td colSpan={COLUMNS.length} />
              </tr>
            ) : null}
          </>
        )}
      </DataTable>

      <LeadFollowUpDialog
        lead={editing}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={onSaved}
      />
    </>
  );
}
