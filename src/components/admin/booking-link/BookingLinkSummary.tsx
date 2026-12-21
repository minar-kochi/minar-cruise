"use client";

import { formatPaise } from "@/components/admin/booking/money";
import { FormError, SubmitButton } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/skeleton";
import type { TSelectableSchedule } from "@/db/data/dto/bookingLink";
import type { TBookingLinkQuote } from "@/lib/helpers/bookingLink/quote";
import { formatIstRange } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { ChevronUp, Link2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { sailingDayLabel, scheduleDayKey } from "./ScheduleOption";
import { describeGuests, expiryChoiceLabel } from "./bookingLinkCopy";

export type BookingLinkSummaryProps = {
  schedule?: TSelectableSchedule;
  name?: string;
  phone?: string;
  email?: string;
  adults: number;
  /** Named `kids`, not `children`: React reserves that prop. */
  kids: number;
  babies: number;
  paymentType: "ADVANCE" | "FULL";
  expiryHours: number;
  /** From the shared quote helper, null until a sailing and a paying guest exist. */
  quote: TBookingLinkQuote | null;
  gstRate?: number;
  /** The tax rate is still loading: show a placeholder, never a guessed amount. */
  quotePending?: boolean;
  pending: boolean;
  error?: ReactNode;
  className?: string;
};

/**
 * What the customer will be sent, in the words the operator reads out on the
 * call, with the form's one primary action under it.
 *
 * ONE element serves both layouts. From `xl` it is a sticky column beside the
 * form, always expanded. Below `xl` it is a bar stuck to the bottom of the
 * viewport: a single line with the amount due now and the button, which opens
 * upward to the full breakdown. Rendering it once keeps a single submit button
 * in the DOM and a single live region for the amount.
 */
export function BookingLinkSummary({
  schedule,
  name,
  phone,
  email,
  adults,
  kids,
  babies,
  paymentType,
  expiryHours,
  quote,
  gstRate,
  quotePending = false,
  pending,
  error,
  className,
}: BookingLinkSummaryProps) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const advance = paymentType === "ADVANCE";

  const headline = quote ? (
    <>
      <span className="text-lg font-semibold tabular-nums leading-6">
        {formatPaise(quote.payableNowPaise)}
      </span>{" "}
      <span className="text-sm text-muted-foreground">
        now
        {quote.balancePaise > 0
          ? ` of ${formatPaise(quote.fullTotalPaise)}`
          : ", paid in full"}
      </span>
    </>
  ) : quotePending ? (
    <Skeleton className="h-6 w-28" />
  ) : (
    <span className="text-sm text-muted-foreground">
      {schedule
        ? "Amount set by the customer's guest count"
        : "Choose a sailing to start"}
    </span>
  );

  const contact = [phone, email].filter(Boolean).join(", ");

  return (
    <aside
      aria-labelledby={`${detailsId}-title`}
      className={cn(
        // Phone / tablet: pinned to the bottom of the viewport.
        "sticky bottom-0 z-20 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2",
        // Desktop: a sticky column under the admin header (h-12).
        "xl:top-16 xl:bottom-auto xl:z-auto xl:p-0",
        className,
      )}
    >
      <div className="rounded-lg border bg-card shadow-[0_-4px_16px_-8px_hsl(240_10%_10%/0.14)] xl:shadow-[0_1px_2px_hsl(240_10%_10%/0.04)]">
        <h2 id={`${detailsId}-title`} className="sr-only xl:not-sr-only xl:block xl:px-4 xl:pb-0.5 xl:pt-3 xl:text-base xl:font-semibold xl:leading-6">
          Summary
        </h2>

        {/* The breakdown. Always open on desktop; opens upward on phones. */}
        <div
          id={detailsId}
          className={cn(
            "overflow-y-auto overscroll-contain border-b px-4 xl:block xl:max-h-none xl:overflow-visible xl:border-0",
            expanded ? "block max-h-[min(55dvh,28rem)]" : "hidden",
          )}
        >
          <dl className="divide-y text-sm">
            <Row label="Sailing">
              {schedule ? (
                <>
                  <span className="block font-medium">
                    {schedule.Package?.title ?? "Untitled package"}
                  </span>
                  <span className="block tabular-nums text-muted-foreground">
                    {sailingDayLabel(scheduleDayKey(schedule))},{" "}
                    {formatIstRange(schedule.startsAt, schedule.endsAt)}
                  </span>
                </>
              ) : (
                <Muted>Not chosen yet</Muted>
              )}
            </Row>
            <Row label="Customer">
              {name || contact ? (
                <>
                  {name ? <span className="block font-medium">{name}</span> : null}
                  {contact ? (
                    <span className="block break-words text-muted-foreground">
                      {contact}
                    </span>
                  ) : null}
                </>
              ) : (
                <Muted>They fill in their details</Muted>
              )}
            </Row>
            <Row label="Guests">
              {adults + kids + babies > 0 ? (
                describeGuests(adults, kids, babies)
              ) : (
                <Muted>They choose on the link</Muted>
              )}
            </Row>
            <Row label="Link">
              <span className="block">{expiryChoiceLabel(expiryHours)}</span>
              <span className="block text-muted-foreground">
                Earlier if the booking cut-off comes first. Works once.
              </span>
            </Row>
          </dl>

          <div className="py-2.5">
            {quote ? (
              <>
              <dl className="space-y-1 text-sm tabular-nums">
                {adults > 0 && schedule?.Package ? (
                  <Money
                    label={`${adults} × ${formatPaise(schedule.Package.adultPrice)} adult`}
                    value={quote.adultSubtotalPaise}
                  />
                ) : null}
                {kids > 0 && schedule?.Package ? (
                  <Money
                    label={`${kids} × ${formatPaise(schedule.Package.childPrice)} child`}
                    value={quote.childSubtotalPaise}
                  />
                ) : null}
                <Money label={`GST ${gstRate ?? ""}%`} value={quote.gstPaise} />
                <Money
                  label="Total"
                  value={quote.fullTotalPaise}
                  className="border-t pt-1.5 font-medium text-foreground"
                />
                <Money
                  label={advance ? "Pays now, 50% advance" : "Pays now, in full"}
                  value={quote.payableNowPaise}
                  className="font-semibold text-brand"
                />
                {quote.balancePaise > 0 ? (
                  <Money
                    label="Balance at boarding"
                    value={quote.balancePaise}
                  />
                ) : null}
              </dl>
              <p className="pt-2 text-[0.8125rem] leading-5 text-muted-foreground">
                Recalculates if the customer changes the guests.
              </p>
              </>
            ) : quotePending ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : schedule?.Package ? (
              <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                <span className="tabular-nums">
                  {formatPaise(schedule.Package.adultPrice)}
                </span>{" "}
                per adult,{" "}
                <span className="tabular-nums">
                  {formatPaise(schedule.Package.childPrice)}
                </span>{" "}
                per child, plus GST. Add guests to quote an exact amount.
              </p>
            ) : (
              <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                Prices appear once a sailing is chosen.
              </p>
            )}
          </div>
        </div>

        {/* Always visible: amount due now, the toggle (phones), the action. */}
        <div className="space-y-2.5 px-4 py-2.5 xl:pb-4 xl:pt-0">
          <div className="flex min-h-9 items-center justify-between gap-3 xl:hidden">
            <p className="min-w-0 truncate">{headline}</p>
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={detailsId}
              onClick={() => setExpanded((v) => !v)}
              className="-mr-2 inline-flex h-9 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {expanded ? "Hide" : "Details"}
              <ChevronUp
                aria-hidden
                className={cn(
                  "size-4 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
                  !expanded && "rotate-180",
                )}
              />
            </button>
          </div>

          <FormError>{error}</FormError>

          <SubmitButton
            pending={pending}
            pendingLabel="Generating link"
            className="w-full"
          >
            <Link2 className="mr-2 size-4" aria-hidden />
            Generate link
          </SubmitButton>
        </div>

        {/* The ONE polite announcement for the guest steppers and the amount
            (the steppers are silent here), so a change is read once. */}
        <p className="sr-only" aria-live="polite">
          {[
            adults + kids + babies > 0
              ? `${describeGuests(adults, kids, babies)}.`
              : "No guests set.",
            quote
              ? `Customer pays ${formatPaise(quote.payableNowPaise)} now, ${formatPaise(quote.fullTotalPaise)} in total.`
              : null,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      </div>
    </aside>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

function Money({
  label,
  value,
  className,
}: {
  label: string;
  value: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 text-muted-foreground",
        className,
      )}
    >
      <dt className="min-w-0">{label}</dt>
      <dd className="shrink-0">{formatPaise(value)}</dd>
    </div>
  );
}
