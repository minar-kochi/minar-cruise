"use client";
import { formatIstRange } from "@/lib/datetime";
import { trpc } from "@/app/_trpc/client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { VIEW_BEFORE_PX } from "@/constants/config";
import { TRPCError } from "@trpc/server";
import {
  dayKeyOfDateColumn,
  EMPTY_DISPLAY,
  formatDayKey,
  formatIstDate,
} from "@/lib/datetime";
import {
  Eye,
  Loader2,
  Mail,
  MoreHorizontal,
  RefreshCw,
  Search,
  Ticket,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useEffect, useMemo } from "react";
import toast from "react-hot-toast";
import { useInView } from "react-intersection-observer";
import {
  AdminPage,
  DataCell,
  DataRow,
  DataTable,
  EmptyState,
  ErrorState,
  MobileCard,
  ToneBadge,
  type DataColumn,
} from "@/components/admin/ui";
import { formatRupees } from "@/components/admin/booking/money";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 40;

const COLUMNS: DataColumn[] = [
  { key: "n", header: "#", className: "w-12", hideBelow: "lg" },
  { key: "guest", header: "Guest" },
  { key: "sailing", header: "Sailing", hideBelow: "lg" },
  { key: "phone", header: "Phone", hideBelow: "md" },
  { key: "guests", header: "Guests", align: "right", hideBelow: "sm" },
  { key: "advance", header: "Advance", align: "right", hideBelow: "lg" },
  { key: "total", header: "Total", align: "right" },
  { key: "mode", header: "Paid via", hideBelow: "lg" },
  { key: "booked", header: "Booked on", hideBelow: "md" },
  { key: "actions", header: "Actions", srOnly: true, className: "w-12" },
];

export default function RecentBookingsPage() {
  const [input, setInputText] = useState("");
  const debouncedSearch = useDebounce(input, 500); // Debounce search input

  const {
    data: bookings,
    isLoading,
    fetchNextPage,
    isFetchingNextPage,
    hasNextPage,
    refetch,
    isRefetching,
    error,
  } = trpc.admin.booking.getRecentBookingsInfinity.useInfiniteQuery(
    {
      limit: PAGE_SIZE,
      search: debouncedSearch,
    },
    {
      getNextPageParam: (lastPage) => lastPage?.nextCursor,
      refetchOnWindowFocus: false,
    },
  );

  const router = useRouter();
  const { mutate: resendEmailMutation, isPending: isResendingEmail } =
    trpc.admin.booking.resendConfirmationEmail.useMutation({
      onSuccess(data, variables, context) {
        if (data.isAdminFailed) {
          toast.error("Sent to the guest, but the copy to the admin failed.");
        } else {
          toast.success("Confirmation email sent.");
        }
      },
      onError(error, variables, context) {
        if (error instanceof TRPCError) {
          toast.error(error.message);
          return;
        }
        toast.error("Couldn't send the email. Try again.");
      },
    });

  const { ref } = useInView({
    threshold: 0,
    rootMargin: `${VIEW_BEFORE_PX}px 0px`,
    onChange(inView, entry) {
      if (entry.isIntersecting && hasNextPage && !isFetchingNextPage) {
        fetchNextPage();
      }
    },
  });

  const resendEmail = (bookingId: string) => {
    if (isResendingEmail) return;

    const loadingToast = toast.loading("Sending email");
    resendEmailMutation(
      { bookingId },
      {
        onSettled: () => {
          toast.dismiss(loadingToast);
        },
      },
    );
  };

  const viewBooking = (scheduleId: string) => {
    router.push(`/admin/booking/view/${scheduleId}`);
  };

  const totalBookings = useMemo(() => {
    if (!bookings?.pages) return 0;
    return bookings.pages.reduce(
      (total, page) => total + page.response.length,
      0,
    );
  }, [bookings]);

  // One flat list, formatted once, rendered twice: table rows and phone cards.
  const rows = useMemo(
    () =>
      bookings?.pages.flatMap((page, pageNum) =>
        page.response.map((booking, index) => ({
          booking,
          key: `booking-${booking.id}-${index}`,
          n: pageNum * PAGE_SIZE + index + 1,
          bookedOn: formatIstDate(booking.createdAt ?? new Date(), "dateSlash"),
          sailingDay: formatDayKey(
            dayKeyOfDateColumn(booking.schedule.day ?? new Date()),
            "dateSlash",
          ),
          totalCount:
            booking.numOfAdults + booking.numOfChildren + booking.numOfBaby,
          timeSlot: formatIstRange(
            booking.schedule.startsAt,
            booking.schedule.endsAt,
          ),
          packageTitle: booking.schedule.Package?.title || "No package",
          mode: booking.payment?.modeOfPayment,
        })),
      ) ?? [],
    [bookings],
  );

  const rowMenu = (booking: (typeof rows)[number]["booking"]) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          // 44px tap target on the phone card; the table's 32px from md.
          className="size-11 md:size-8"
          title="Booking actions"
          aria-label={`Actions for ${booking.user.name}`}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={() => viewBooking(booking.scheduleId)}>
          <Eye className="mr-2 size-4" aria-hidden />
          Open sailing
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => resendEmail(booking.id)}
          disabled={isResendingEmail}
        >
          <Mail className="mr-2 size-4" aria-hidden />
          Resend confirmation email
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const isSearching = input !== debouncedSearch;
  const hasRows = totalBookings > 0;

  return (
    <AdminPage
      title="Recent bookings"
      description="Online and offline bookings, newest first."
      width="full"
    >
      <DataTable
        caption="Recent bookings, newest first"
        columns={COLUMNS}
        bounded={false}
        isLoading={isLoading}
        skeletonRows={10}
        cards={rows.map((row) => (
          <MobileCard
            key={row.key}
            href={`/admin/booking/view/${row.booking.scheduleId}`}
            label={`${row.booking.user.name}, open the ${row.sailingDay} sailing`}
            title={row.booking.user.name}
            meta={[
              `${row.packageTitle}, ${row.sailingDay}, ${row.timeSlot}`,
              `${row.booking.user.contact}, ${row.totalCount} ${row.totalCount === 1 ? "guest" : "guests"}`,
              `Booked ${row.bookedOn}`,
            ]}
            status={
              row.mode ? (
                <ToneBadge tone={row.mode === "ONLINE" ? "info" : "neutral"}>
                  {row.mode}
                </ToneBadge>
              ) : undefined
            }
            value={formatRupees(row.booking.payment?.totalAmount)}
            menu={rowMenu(row.booking)}
          />
        ))}
        error={
          error && !bookings ? (
            <ErrorState
              title="Couldn't load recent bookings"
              description={error.message}
              onRetry={() => refetch()}
              retrying={isRefetching}
            />
          ) : undefined
        }
        isEmpty={!hasRows}
        empty={
          input ? (
            <EmptyState
              icon={Search}
              title={`No bookings match "${input}"`}
              description="Check the spelling, or search by phone number or booking id instead."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setInputText("")}
                >
                  Clear search
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Ticket}
              title="No bookings yet"
              description="Online bookings appear here once paid, and offline ones once added on a sailing."
            />
          )
        }
        toolbar={
          <>
            <div className="relative w-full sm:max-w-sm">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                type="search"
                value={input}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Booking id, name, email or phone"
                aria-label="Search bookings"
                className="h-10 pl-8 pr-10 md:h-9"
              />
              {isSearching ? (
                <Loader2
                  className="absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
                  aria-label="Searching"
                />
              ) : input ? (
                <button
                  type="button"
                  onClick={() => setInputText("")}
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-4" aria-hidden />
                </button>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              {hasRows ? (
                <span className="text-sm tabular-nums text-muted-foreground">
                  {totalBookings} shown
                </span>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetch()}
                disabled={isRefetching}
              >
                <RefreshCw
                  className={cn(
                    "mr-1.5 size-4",
                    isRefetching && "animate-spin",
                  )}
                  aria-hidden
                />
                Refresh
              </Button>
            </div>
          </>
        }
        footer={
          hasRows ? (
            <div className="flex w-full flex-col items-center gap-2">
              <div ref={ref} className="h-px w-full" aria-hidden />
              {hasNextPage ? (
                <Button
                  onClick={() => fetchNextPage()}
                  disabled={isFetchingNextPage}
                  variant="outline"
                  size="sm"
                >
                  {isFetchingNextPage ? (
                    <>
                      <Loader2
                        className="mr-1.5 size-4 animate-spin"
                        aria-hidden
                      />
                      Loading more
                    </>
                  ) : (
                    "Load more"
                  )}
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  End of the list. {totalBookings} bookings.
                </p>
              )}
            </div>
          ) : undefined
        }
      >
        {rows.map(
          ({
            booking,
            key,
            n,
            bookedOn,
            sailingDay,
            totalCount,
            timeSlot,
            packageTitle,
            mode,
          }) => (
            <DataRow key={key}>
              <DataCell
                hideBelow="lg"
                className="tabular-nums text-muted-foreground"
              >
                {n}
              </DataCell>
              <DataCell className="min-w-[12rem]">
                <span className="block font-medium">{booking.user.name}</span>
                <span className="block max-w-[16rem] truncate text-xs text-muted-foreground">
                  {booking.user.email}
                </span>
                {/* Folded in for the columns hidden at this width. */}
                <span className="block text-xs tabular-nums text-muted-foreground md:hidden">
                  {booking.user.contact} · {totalCount} guests
                </span>
                <span className="block text-xs text-muted-foreground lg:hidden">
                  {packageTitle}, {sailingDay}
                </span>
              </DataCell>
              <DataCell hideBelow="lg">
                <span className="block font-medium">{packageTitle}</span>
                <span className="block whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                  {sailingDay}, {timeSlot}
                </span>
              </DataCell>
              <DataCell
                hideBelow="md"
                className="whitespace-nowrap tabular-nums"
              >
                {booking.user.contact}
              </DataCell>
              <DataCell numeric hideBelow="sm">
                {totalCount}
              </DataCell>
              {/* A RESERVED hold has no Payments row yet, so
                    nothing has been collected against it. */}
              <DataCell numeric hideBelow="lg">
                {formatRupees(booking.payment?.advancePaid)}
              </DataCell>
              <DataCell numeric className="font-medium">
                {formatRupees(booking.payment?.totalAmount)}
              </DataCell>
              <DataCell hideBelow="lg">
                {mode ? (
                  <ToneBadge tone={mode === "ONLINE" ? "info" : "neutral"}>
                    {mode}
                  </ToneBadge>
                ) : (
                  <span className="text-muted-foreground">{EMPTY_DISPLAY}</span>
                )}
              </DataCell>
              <DataCell
                hideBelow="md"
                className="whitespace-nowrap tabular-nums"
              >
                {bookedOn}
              </DataCell>
              <DataCell align="right" className="py-1">
                {rowMenu(booking)}
              </DataCell>
            </DataRow>
          ),
        )}
      </DataTable>
    </AdminPage>
  );
}

// Custom debounce hook (add this to your hooks folder)
function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(handler);
    };
  }, [value, delay]);

  return debouncedValue;
}
