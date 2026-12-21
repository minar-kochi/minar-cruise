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
import { Input } from "@/components/ui/input";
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
import { formatIstDate } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import type { AppRouter } from "@/server/routers";
import { keepPreviousData } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import {
  Eye,
  ListPlus,
  Loader2,
  MessageCircle,
  Phone,
  Search,
  SlidersHorizontal,
  Users,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { AddToCallListDialog } from "./AddToCallListDialog";
import {
  activeFilterChips,
  CATEGORY_LABEL,
  EMPTY_FILTERS,
  quickLists,
  SEGMENTS,
  toQuery,
  type TCustomerFilters,
} from "./customerFilters";
import { MoreFiltersDialog } from "./MoreFiltersDialog";
import { PersonDialog } from "./PersonDialog";

type TSort = "RECENT" | "SPENT" | "TRIPS" | "PARTY";
const SORTS: { value: TSort; label: string }[] = [
  { value: "RECENT", label: "Most recent first" },
  { value: "SPENT", label: "Spent the most" },
  { value: "TRIPS", label: "Most trips" },
  { value: "PARTY", label: "Biggest group" },
];

/** Same cap as CALL_LIST_BULK_MAX on the server. */
const BULK_MAX = 300;
const PAGE_SIZE = 25;

const COLUMNS: DataColumn[] = [
  { key: "person", header: "Person" },
  { key: "trips", header: "Trips", hideBelow: "md" },
  { key: "spent", header: "Spent", align: "right", hideBelow: "sm" },
  { key: "seen", header: "Last seen", hideBelow: "lg" },
  { key: "status", header: "Status" },
  { key: "actions", header: "Actions", srOnly: true, className: "w-40" },
];

type TPersonRow = inferRouterOutputs<AppRouter>["admin"]["people"]["list"]["items"][number];
type TPersonView = ReturnType<typeof toView>;
type TAction = (action: "view" | "add", row: TPersonRow) => void;
type TMeasure = (el: Element | null) => void;

/** Every display string for one row, worked out once per data change. */
function toView(p: TPersonRow) {
  const unpaid = p.unpaidAttempts;
  return {
    p,
    key: p.key,
    name: p.name,
    contact: [p.phone, p.email].filter(Boolean).join(" · "),
    trips:
      p.trips > 0
        ? `${p.trips} trip${p.trips === 1 ? "" : "s"}, last ${formatIstDate(p.lastSailedAt, "dateLong")}`
        : p.nextSailAt
          ? "First trip coming up"
          : "Never sailed",
    next: p.nextSailAt ? `Next trip ${formatIstDate(p.nextSailAt, "dateLongWeekday")}` : null,
    // Package names say more than the category ("Sunset with Dinner cruise").
    cruises: p.packages.join(", ") || p.categories.map((c) => CATEGORY_LABEL[c]).join(", "),
    spent: p.spent > 0 ? formatPaise(p.spent * 100) : null,
    seen: p.lastSeenAt ? formatIstDate(p.lastSeenAt, "dateLong") : "Unknown",
    attempts: unpaid > 0 ? `${unpaid} unpaid attempt${unpaid === 1 ? "" : "s"}` : null,
    tel: telLink(p.phone),
    whatsApp: whatsAppLink(
      p.phone,
      p.trips > 0
        ? `Hi ${p.name}, this is Minar Cruise. Thank you for sailing with us before. Would you like to hear about our upcoming cruises?`
        : `Hi ${p.name}, this is Minar Cruise. You were looking at a cruise with us. Can we help you plan one?`,
    ),
  };
}

/**
 * Memoised, and handed one stable callback: opening a dialog, typing in the
 * search box or loading another page does not re-render the rows on screen.
 */
const PersonTableRow = memo(function PersonTableRow({
  v,
  onAction,
  index,
  measure,
}: {
  v: TPersonView;
  onAction: TAction;
  index: number;
  measure: TMeasure;
}) {
  return (
    <DataRow ref={measure} data-index={index}>
      <DataCell className="min-w-[12rem]">
        <button
          type="button"
          className="block text-left font-medium underline-offset-2 hover:underline"
          onClick={() => onAction("view", v.p)}
        >
          {v.name}
        </button>
        {v.contact ? (
          <span className="block text-xs tabular-nums text-muted-foreground">
            {v.contact}
            {v.p.otherContacts > 0 ? ` +${v.p.otherContacts} more` : ""}
          </span>
        ) : null}
        <span className="block text-xs text-muted-foreground md:hidden">{v.trips}</span>
        {v.spent ? (
          <span className="block text-xs tabular-nums text-muted-foreground sm:hidden">
            Spent {v.spent}
          </span>
        ) : null}
      </DataCell>

      <DataCell hideBelow="md">
        <span className="block">{v.trips}</span>
        <span className="block text-xs text-muted-foreground">
          {v.next ?? (v.cruises || "No cruise yet")}
        </span>
      </DataCell>

      <DataCell numeric hideBelow="sm">
        {v.spent ?? <span className="text-muted-foreground">None</span>}
      </DataCell>

      <DataCell hideBelow="lg">
        <span className="block">{v.seen}</span>
        {v.attempts ? (
          <span className="block text-xs text-muted-foreground">{v.attempts}</span>
        ) : null}
      </DataCell>

      <DataCell>
        <StatusBadge status={v.p.segment} />
        {v.p.onCallList ? (
          <span className="mt-1 block text-xs text-info-text">On the call list</span>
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
            title={v.p.onCallList ? "Already on the call list" : "Add to call list"}
            aria-label={`Add ${v.name} to the call list`}
            disabled={v.p.onCallList}
            onClick={() => onAction("add", v.p)}
          >
            <ListPlus className="size-4" aria-hidden />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            title="View profile"
            aria-label={`View ${v.name}`}
            onClick={() => onAction("view", v.p)}
          >
            <Eye className="size-4" aria-hidden />
          </Button>
        </div>
      </DataCell>
    </DataRow>
  );
});

const PersonCard = memo(function PersonCard({
  v,
  onAction,
  index,
  measure,
}: {
  v: TPersonView;
  onAction: TAction;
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
        v.trips,
        v.next ?? v.attempts ?? `Last seen ${v.seen}`,
      ]}
      status={<StatusBadge status={v.p.segment} />}
      value={v.spent ?? undefined}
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
          <Button type="button" variant="outline" size="sm" onClick={() => onAction("view", v.p)}>
            <Eye className="mr-1.5 size-4" aria-hidden />
            View
          </Button>
        </>
      }
    />
  );
});

export default function CustomersTable() {
  const [filters, setFilters] = useState<TCustomerFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<TSort>("RECENT");
  const [search, setSearch] = useState("");
  const [activeList, setActiveList] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [viewKey, setViewKey] = useState<string | null>(null);
  const [viewOpen, setViewOpen] = useState(false);
  const [addTarget, setAddTarget] = useState<
    | { kind: "one"; key: string; name: string }
    | { kind: "all"; filters: TCustomerFilters; total: number }
    | null
  >(null);
  const [addOpen, setAddOpen] = useState(false);

  // Render ONE layout. The table kit can show cards and rows together and hide
  // one with CSS, which puts every person in the DOM twice.
  const isPhone = useMediaQuery("(max-width: 767px)", { initializeWithValue: false });

  // Search waits for a pause in typing rather than querying every keystroke.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === search ? f : { ...f, q: search })), 300);
    return () => clearTimeout(t);
  }, [search]);

  const lists = useMemo(() => quickLists(), []);
  const chosenList = lists.find((l) => l.id === activeList);

  const utils = trpc.useUtils();
  const input = useMemo(
    () => ({ filters: toQuery(filters), sort, limit: PAGE_SIZE }),
    [filters, sort],
  );
  const {
    data,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    error,
    refetch,
    isRefetching,
  } = trpc.admin.people.list.useInfiniteQuery(input, {
    getNextPageParam: (last) => last.nextCursor,
    // A new search or filter keeps the old rows on screen until results land.
    placeholderData: keepPreviousData,
    // Refetching an infinite list refetches every loaded page; not on each focus.
    staleTime: 30_000,
  });

  const total = data?.pages[0]?.total ?? 0;
  const counts = data?.pages[0]?.counts;
  const { data: packageOptions } = trpc.admin.people.packages.useQuery(undefined, {
    enabled: filters.packageIds.length > 0 || filters.categories.length > 0,
    staleTime: 60_000,
  });
  const packageInfo = useMemo(
    () => new Map((packageOptions ?? []).map((k) => [k.id, { title: k.title, category: k.category }])),
    [packageOptions],
  );
  const chips = activeFilterChips(filters, packageInfo);
  const anyFilter = chips.length > 0 || filters.segment !== "ALL" || !!filters.q.trim();

  const views = useMemo(
    () => (data?.pages.flatMap((p) => p.items) ?? []).map(toView),
    [data],
  );

  // Only the rows on screen are in the DOM, however many pages are loaded.
  const virtual = useVirtualRows({
    count: views.length,
    isPhone,
    estimate: isPhone ? 120 : 60,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  });

  const onAction = useCallback<TAction>((action, row) => {
    if (action === "view") {
      setViewKey(row.key);
      setViewOpen(true);
    } else {
      setAddTarget({ kind: "one", key: row.key, name: row.name });
      setAddOpen(true);
    }
  }, []);

  /** Flip one row to "on the call list" in place, rather than refetching. */
  const onAddedOne = useCallback(
    (key: string) => {
      utils.admin.people.list.setInfiniteData(input, (old) => {
        if (!old) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            items: page.items.flatMap((item) =>
              item.key !== key
                ? [item]
                : filters.hideOnCallList
                  ? []
                  : [{ ...item, onCallList: true }],
            ),
          })),
        };
      });
      void utils.admin.people.list.invalidate(undefined, { refetchType: "none" });
    },
    [utils, input, filters.hideOnCallList],
  );

  function applyList(id: string) {
    if (activeList === id) {
      setActiveList(null);
      setFilters({ ...EMPTY_FILTERS, q: filters.q });
      return;
    }
    const l = lists.find((x) => x.id === id)!;
    setActiveList(id);
    setFilters({ ...l.filters, q: filters.q });
  }

  const chipClass = (on: boolean) =>
    cn(
      "h-10 shrink-0 snap-start transition-colors duration-150 md:h-8",
      on &&
        "bg-brand-subtle font-medium text-brand-subtle-foreground hover:bg-brand-subtle hover:text-brand-subtle-foreground",
    );

  return (
    <div className="space-y-3">
      {/* Search, sort, filters */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search by name, phone or email"
            placeholder="Search name, phone or email"
            className="pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          <Select value={sort} onValueChange={(v) => setSort(v as TSort)}>
            <SelectTrigger className="w-full sm:w-48" aria-label="Sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            className="shrink-0 gap-1.5"
            onClick={() => setMoreOpen(true)}
          >
            <SlidersHorizontal className="size-4" aria-hidden />
            Filters
            {chips.length ? (
              <span className="tabular-nums text-muted-foreground">{chips.length}</span>
            ) : null}
          </Button>
        </div>
      </div>

      {/* Quick lists */}
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">Quick lists</p>
        <div
          role="group"
          aria-label="Quick lists"
          className="-mx-3 flex snap-x gap-1 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] md:mx-0 md:flex-wrap md:px-0 [&::-webkit-scrollbar]:hidden"
        >
          {lists.map((l) => (
            <Button
              key={l.id}
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={activeList === l.id}
              onClick={() => applyList(l.id)}
              className={chipClass(activeList === l.id)}
            >
              {l.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Active filters, each removable */}
      {chips.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <Button
              key={c.key}
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 gap-1 pr-1.5"
              aria-label={`Remove filter: ${c.label}`}
              onClick={() => {
                setActiveList(null);
                setFilters((f) => c.clear(f));
              }}
            >
              {c.label}
              <X className="size-3.5" aria-hidden />
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8"
            onClick={() => {
              setActiveList(null);
              setFilters({ ...EMPTY_FILTERS, q: filters.q, segment: filters.segment });
            }}
          >
            Clear all
          </Button>
        </div>
      ) : null}

      <DataTable
        caption="Customers"
        columns={COLUMNS}
        scrollRef={virtual.scrollRef}
        cardsRef={virtual.cardsRef}
        cards={
          isPhone ? (
            <>
              {virtual.padTop > 0 ? <li aria-hidden style={{ height: virtual.padTop }} /> : null}
              {virtual.items.map((it) => (
                <PersonCard
                  key={views[it.index].key}
                  v={views[it.index]}
                  onAction={onAction}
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
              title="Couldn't load customers"
              description={error.message}
              onRetry={() => refetch()}
              retrying={isRefetching}
            />
          ) : undefined
        }
        isEmpty={views.length === 0}
        empty={
          <EmptyState
            icon={Users}
            title={anyFilter ? "Nobody matches these filters." : "No customers yet."}
            description={
              anyFilter
                ? "Remove a filter or try another quick list."
                : "Everyone who books or tries to book shows up here."
            }
          />
        }
        toolbar={
          <div className="flex w-full flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div
              role="group"
              aria-label="Show"
              className="-mx-3 flex min-w-0 flex-1 snap-x gap-1 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] md:mx-0 md:flex-none md:px-0 [&::-webkit-scrollbar]:hidden"
            >
              {SEGMENTS.map((s) => {
                const on = filters.segment === s.value;
                const n = counts?.[s.value];
                return (
                  <Button
                    key={s.value}
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-pressed={on}
                    onClick={() => {
                      setActiveList(null);
                      setFilters((f) => ({ ...f, segment: s.value }));
                    }}
                    className={chipClass(on)}
                  >
                    {s.label}
                    {n !== undefined ? (
                      <span className="ml-1.5 tabular-nums text-muted-foreground">{n}</span>
                    ) : null}
                  </Button>
                );
              })}
            </div>
            {anyFilter && total > 0 ? (
              <Button
                type="button"
                size="sm"
                className="shrink-0 gap-1.5"
                disabled={total > BULK_MAX}
                title={total > BULK_MAX ? `Narrow the filters to ${BULK_MAX} or fewer people` : undefined}
                onClick={() => {
                  setAddTarget({ kind: "all", filters, total });
                  setAddOpen(true);
                }}
              >
                <ListPlus className="size-4" aria-hidden />
                {total > BULK_MAX
                  ? `${total} people, narrow to ${BULK_MAX} to add`
                  : `Add ${total} to call list`}
              </Button>
            ) : null}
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
                `Load more (${total - views.length} left)`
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
              <PersonTableRow
                key={views[it.index].key}
                v={views[it.index]}
                onAction={onAction}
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

      <MoreFiltersDialog
        open={moreOpen}
        onOpenChange={setMoreOpen}
        value={filters}
        onApply={(next) => {
          setActiveList(null);
          setFilters(next);
        }}
      />
      <PersonDialog personKey={viewKey} open={viewOpen} onOpenChange={setViewOpen} />
      <AddToCallListDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        target={addTarget}
        onAddedOne={onAddedOne}
        defaultReason={
          addTarget?.kind === "all"
            ? (chosenList?.reason ?? "From a customer filter")
            : "Picked from Customers"
        }
      />
    </div>
  );
}
