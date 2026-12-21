"use client";

import { formatPaise } from "@/components/admin/booking/money";
import { ActionBar, AdminSection, Notice } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { TSelectableSchedule } from "@/db/data/dto/bookingLink";
import {
  formatDayKey,
  formatIstDateTime,
  formatIstRange,
  formatIstTime,
} from "@/lib/datetime";
import {
  DEFAULT_ADVANCE_PERCENT,
  type TBookingLinkQuote,
} from "@/lib/helpers/bookingLink/quote";
import { cn } from "@/lib/utils";
import {
  Check,
  Copy,
  Download,
  List,
  Plus,
  RotateCcw,
} from "lucide-react";
import Link from "next/link";
import Qrcode from "qrcode";
import { useEffect, useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { describeGuests, firstName, relativeFromNow } from "./bookingLinkCopy";
import { sailingDayLabel, scheduleDayKey } from "./ScheduleOption";
import { ShareButtons } from "./ShareButtons";

export type TGeneratedLink = {
  url: string;
  expiresAt: Date;
  /** True when the TTL was shortened to the operational cut-off. */
  clampedToDeparture: boolean;
  schedule?: TSelectableSchedule;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  adults: number;
  children: number;
  babies: number;
  paymentType: "ADVANCE" | "FULL";
  /** The preview the operator read out, or null when guests were left open. */
  quote: TBookingLinkQuote | null;
};

/**
 * The result: the link, ready to send while the customer is still on the line.
 *
 * Copy is the one filled button, because pasting into an open chat is the
 * most common move; the share targets address the customer's number directly
 * when one was given. Expiry is spelled out as a date and as "in 3 days", so
 * the operator can say it without doing arithmetic. The QR is for a customer
 * standing at the desk.
 *
 * Focus moves to the heading on arrival, so a screen reader announces the
 * result instead of silence where the form's button used to be.
 */
export function GeneratedLinkPanel({
  url,
  expiresAt,
  clampedToDeparture,
  schedule,
  name,
  phone,
  email,
  adults,
  children,
  babies,
  paymentType,
  quote,
  onCreateAnother,
  onSameSailing,
}: TGeneratedLink & {
  onCreateAnother: () => void;
  onSameSailing: () => void;
}) {
  const [qr, setQr] = useState<string>();
  const [copied, setCopied] = useState(false);
  const headingRef = useRef<HTMLSpanElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    return () => clearTimeout(copiedTimer.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Qrcode.toDataURL(url, {
      width: 512,
      margin: 2,
      color: { dark: "#000000", light: "#FFFFFF" },
    })
      .then((dataUrl) => {
        if (!cancelled) setQr(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQr(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard blocked (http, old browser): select it for a manual copy.
      urlRef.current?.focus();
      urlRef.current?.select();
      toast.error("Couldn't copy. The link is selected: copy it by hand.");
    }
  }

  const packageTitle = schedule?.Package?.title ?? "cruise";
  const dayKey = schedule ? scheduleDayKey(schedule) : null;
  const when = schedule && dayKey
    ? `${formatDayKey(dayKey, "dateLongWeekday")}, departing ${formatIstTime(schedule.startsAt)}`
    : null;
  const greet = firstName(name);
  const message = [
    greet ? `Hi ${greet},` : null,
    `here is the link to book your ${packageTitle}${when ? ` on ${when}` : ""}.`,
    "Tap it to confirm your seats and pay:",
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/^here/, "Here");

  const guests = describeGuests(adults, children, babies);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
      <AdminSection
        title={
          <span className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid size-6 shrink-0 place-items-center rounded-full bg-success-subtle text-success-text"
            >
              <Check className="size-3.5" />
            </span>
            <span
              ref={headingRef}
              tabIndex={-1}
              className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Link ready. Send it to {name?.trim() || "the customer"}.
            </span>
          </span>
        }
        description="Works once. The booking is added as soon as it is paid."
        footer={
          <ActionBar
            secondary={
              <>
                <Button asChild variant="ghost">
                  <Link href="/admin/booking-links">
                    <List className="mr-1.5 size-4" aria-hidden />
                    View all links
                  </Link>
                </Button>
                {schedule ? (
                  <Button type="button" variant="outline" onClick={onSameSailing}>
                    <RotateCcw className="mr-1.5 size-4" aria-hidden />
                    Same sailing, new customer
                  </Button>
                ) : null}
              </>
            }
            primary={
              <Button type="button" variant="outline" onClick={onCreateAnother}>
                <Plus className="mr-1.5 size-4" aria-hidden />
                Create another
              </Button>
            }
          />
        }
      >
        <div className="space-y-4">
          {/* The link and its copy button, one row even on a 375px phone. */}
          <div>
            <label htmlFor="generated-link-url" className="text-sm font-medium">
              Payment link
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                id="generated-link-url"
                ref={urlRef}
                readOnly
                value={url}
                onFocus={(e) => e.currentTarget.select()}
                className="h-10 min-w-0 flex-1 rounded-md border bg-background px-3 font-mono text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button
                type="button"
                onClick={handleCopy}
                className="w-[6.5rem] shrink-0"
              >
                <span className="relative mr-1.5 inline-grid size-4 place-items-center">
                  <Copy
                    aria-hidden
                    className={cn(
                      "col-start-1 row-start-1 size-4 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
                      copied ? "scale-75 opacity-0" : "scale-100 opacity-100",
                    )}
                  />
                  <Check
                    aria-hidden
                    className={cn(
                      "col-start-1 row-start-1 size-4 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]",
                      copied ? "scale-100 opacity-100" : "scale-75 opacity-0",
                    )}
                  />
                </span>
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <p role="status" aria-live="polite" className="sr-only">
              {copied ? "Link copied to the clipboard." : ""}
            </p>
          </div>

          <div>
            <p className="text-sm font-medium" id="share-label">
              Send by
            </p>
            <div className="mt-1.5">
              <ShareButtons
                labelledBy="share-label"
                url={url}
                message={message}
                subject={`Your Minar Cruise booking: ${packageTitle}`}
                phone={phone}
                email={email}
              />
            </div>
          </div>

          <ExpiryNote
            expiresAt={expiresAt}
            clampedToDeparture={clampedToDeparture}
          />
        </div>
      </AdminSection>

      <AdminSection title="What the customer gets">
        <dl className="divide-y text-sm">
          <Row label="Sailing">
            {schedule ? (
              <>
                <span className="block font-medium">{packageTitle}</span>
                <span className="block tabular-nums text-muted-foreground">
                  {dayKey ? sailingDayLabel(dayKey) : null},{" "}
                  {formatIstRange(schedule.startsAt, schedule.endsAt)}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">As chosen</span>
            )}
          </Row>
          <Row label="Customer">
            {name || phone || email ? (
              <>
                {name ? <span className="block font-medium">{name}</span> : null}
                {[phone, email].filter(Boolean).length ? (
                  <span className="block break-words text-muted-foreground">
                    {[phone, email].filter(Boolean).join(", ")}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-muted-foreground">Fills in their details</span>
            )}
          </Row>
          <Row label="Guests">
            {guests || (
              <span className="text-muted-foreground">Chooses on the link</span>
            )}
          </Row>
          <Row label="Pays now">
            {quote ? (
              <>
                <span className="block font-semibold tabular-nums text-brand">
                  {formatPaise(quote.payableNowPaise)}
                </span>
                <span className="block tabular-nums text-muted-foreground">
                  {quote.balancePaise > 0
                    ? `of ${formatPaise(quote.fullTotalPaise)}, ${formatPaise(quote.balancePaise)} at boarding`
                    : "Full amount, incl. GST"}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {paymentType === "ADVANCE"
                  ? `${DEFAULT_ADVANCE_PERCENT}% advance of their total`
                  : "The full amount"}
              </span>
            )}
          </Row>
        </dl>

        <div className="mt-3 flex items-center gap-4 border-t pt-3">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qr}
              alt="QR code of the payment link"
              className="size-28 shrink-0 rounded-md border bg-white p-1"
            />
          ) : (
            <Skeleton className="size-28 shrink-0 rounded-md" />
          )}
          <div className="min-w-0 space-y-2">
            <p className="text-[0.8125rem] leading-5 text-muted-foreground">
              For a customer at the desk to scan with their phone.
            </p>
            {qr ? (
              <Button asChild variant="outline" size="sm">
                <a href={qr} download="booking-link-qr.png">
                  <Download className="mr-1.5 size-4" aria-hidden />
                  Download QR
                </a>
              </Button>
            ) : null}
          </div>
        </div>
      </AdminSection>
    </div>
  );
}

function ExpiryNote({
  expiresAt,
  clampedToDeparture,
}: {
  expiresAt: Date;
  clampedToDeparture: boolean;
}) {
  const exact = formatIstDateTime(expiresAt);
  const relative = relativeFromNow(expiresAt);
  return (
    <Notice
      tone={clampedToDeparture ? "warning" : "info"}
      title={
        <>
          Expires {relative}
          <span className="font-normal tabular-nums">, {exact}.</span>
        </>
      }
    >
      {clampedToDeparture
        ? "Sooner than you chose: that is the booking cut-off before departure. Ask them to pay before then."
        : null}
    </Notice>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3 py-2 first:pt-0 last:pb-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
