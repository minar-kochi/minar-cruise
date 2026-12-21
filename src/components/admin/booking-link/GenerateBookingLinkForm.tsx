"use client";

import { trpc } from "@/app/_trpc/client";
import { formatPaise } from "@/components/admin/booking/money";
import {
  AdminSection,
  ChoiceGroup,
  EmptyState,
  ErrorState,
  FieldError as FieldErrorText,
  FormField,
  Notice,
  ToneBadge,
} from "@/components/admin/ui";
import {
  GuestStepper,
  GuestStepperGroup,
} from "@/components/booking-link/GuestStepper";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { TSelectableSchedule } from "@/db/data/dto/bookingLink";
import { formatIstRange, istToday } from "@/lib/datetime";
import {
  computeBookingLinkQuote,
  DEFAULT_ADVANCE_PERCENT,
  type TBookingLinkQuote,
} from "@/lib/helpers/bookingLink/quote";
import { cn } from "@/lib/utils";
import {
  generateBookingLinkSchema,
  TGenerateBookingLink,
} from "@/lib/validators/bookingLink";
import { zodResolver } from "@hookform/resolvers/zod";
import { TRPCClientError } from "@trpc/client";
import { CalendarRange, Check, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { FieldError, FieldErrors, useForm } from "react-hook-form";
import toast from "react-hot-toast";
import { BookingLinkSummary } from "./BookingLinkSummary";
import { EXPIRY_CHOICES } from "./bookingLinkCopy";
import { GeneratedLinkPanel, type TGeneratedLink } from "./GeneratedLinkPanel";
import {
  sailingDayLabel,
  ScheduleOption,
  scheduleDayKey,
  SeatsLeft,
  useSelectableSchedules,
} from "./ScheduleOption";
import { SelectScheduleDialog } from "./SelectScheduleDialog";

/** How many sailings the first step offers inline before "All sailings". */
const QUICK_PICK_COUNT = 4;

const DEFAULT_VALUES: TGenerateBookingLink = {
  scheduleId: "",
  paymentType: "ADVANCE",
  prefillName: "",
  prefillEmail: "",
  prefillPhone: "",
  prefillAdultCount: 0,
  prefillChildCount: 0,
  prefillBabyCount: 0,
  expiryHours: 72,
  allowBelowMinimum: true,
  adminNote: "",
};

/** Pasted numbers arrive as "98765 43210" or "+91-98765-43210"; the validator wants no gaps. */
const compactPhone = (v: unknown) =>
  typeof v === "string" ? v.replace(/[\s().-]/g, "") : v;
const trimmed = (v: unknown) => (typeof v === "string" ? v.trim() : v);

/**
 * Generate a payment link while the customer is still on the phone.
 *
 * The order on screen is the order of the conversation: which sailing, who is
 * coming, how much to take now. The summary beside the form (a bar at the
 * bottom on phones) reads back exactly what the customer will be asked to pay,
 * from the same quote helper the checkout and the webhook use, so the figure
 * said on the call is the figure on the link.
 */
export default function GenerateBookingLinkForm() {
  const [generated, setGenerated] = useState<TGeneratedLink | null>(null);
  const [schedule, setSchedule] = useState<TSelectableSchedule>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [formError, setFormError] = useState<string>();
  const sailingRef = useRef<HTMLDivElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  /** Set when the picker closes because a sailing was chosen, not dismissed. */
  const pickedInDialog = useRef(false);
  /** What was on screen when Generate was pressed, for the result panel. */
  const submitted = useRef<{
    schedule?: TSelectableSchedule;
    quote: TBookingLinkQuote | null;
  }>();

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    clearErrors,
    setFocus,
    formState: { errors },
  } = useForm<TGenerateBookingLink>({
    resolver: zodResolver(generateBookingLinkSchema),
    // Check a field when the operator leaves it, then live as they fix it.
    mode: "onTouched",
    defaultValues: DEFAULT_VALUES,
  });

  const utils = trpc.useUtils();
  const { mutate: generate, isPending } =
    trpc.admin.bookingLink.generate.useMutation({
      onSuccess(res, input) {
        utils.admin.bookingLink.list.invalidate();
        const sent = submitted.current;
        setGenerated({
          url: res.url,
          expiresAt: res.link.expiresAt,
          clampedToDeparture: res.clampedToDeparture,
          schedule: sent?.schedule,
          name: res.link.prefillName,
          phone: res.link.prefillPhone,
          email: res.link.prefillEmail,
          adults: input.prefillAdultCount ?? 0,
          children: input.prefillChildCount ?? 0,
          babies: input.prefillBabyCount ?? 0,
          paymentType: input.paymentType,
          quote: sent?.quote ?? null,
        });
        setFormError(undefined);
        toast.success("Booking link ready to share.");
        window.scrollTo({ top: 0 });
      },
      onError(error) {
        const message =
          error instanceof TRPCClientError
            ? error.message
            : "Couldn't generate the link. Try again.";
        setFormError(message);
        toast.error(message, { duration: 6000 });
      },
    });

  const paymentType = watch("paymentType");
  const adults = watch("prefillAdultCount");
  const children = watch("prefillChildCount");
  const babies = watch("prefillBabyCount");
  const expiryHours = watch("expiryHours");
  const name = watch("prefillName");
  const phone = watch("prefillPhone");
  const email = watch("prefillEmail");

  const { data: taxConfig, isLoading: taxLoading } =
    trpc.admin.taxConfig.getPublicTaxConfig.useQuery(undefined, {
      staleTime: 5 * 60 * 1000,
    });
  const gstRate = taxConfig?.gstRate;

  /**
   * Preview only, so the admin can read the amount back on the call. The
   * authoritative figures come from the price snapshot server-side when the
   * customer opens the link. Same helper, so they agree.
   */
  const quoteFor = (type: "ADVANCE" | "FULL") =>
    schedule?.Package && gstRate !== undefined && adults + children > 0
      ? computeBookingLinkQuote({
          adultPricePaise: schedule.Package.adultPrice,
          childPricePaise: schedule.Package.childPrice,
          gstRate,
          adultCount: adults,
          childCount: children,
          paymentType: type,
        })
      : null;
  const quote = quoteFor(paymentType);
  const advanceQuote = quoteFor("ADVANCE");
  const fullQuote = quoteFor("FULL");
  const quotePending =
    Boolean(schedule?.Package) && adults + children > 0 && taxLoading;

  const overCapacity = schedule
    ? adults + children + babies > schedule.seatsLeft
    : false;

  function pickSchedule(s: TSelectableSchedule) {
    setSchedule(s);
    setValue("scheduleId", s.id, { shouldValidate: true });
    setFormError(undefined);
  }

  function startOver(keepSailing: boolean) {
    reset(
      keepSailing && schedule
        ? { ...DEFAULT_VALUES, scheduleId: schedule.id }
        : DEFAULT_VALUES,
    );
    if (!keepSailing) setSchedule(undefined);
    setFormError(undefined);
    setGenerated(null);
    window.scrollTo({ top: 0 });
  }

  if (generated) {
    return (
      <GeneratedLinkPanel
        {...generated}
        onCreateAnother={() => startOver(false)}
        onSameSailing={() => startOver(true)}
      />
    );
  }

  const onInvalid = (formErrors: FieldErrors<TGenerateBookingLink>) => {
    // The sailing is not an input RHF can focus, so take the operator there.
    if (formErrors.scheduleId) {
      sailingRef.current?.scrollIntoView({ block: "center" });
      sailingRef.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus({ preventScroll: true });
      setFormError("Choose a sailing first.");
      return;
    }
    // Fields with no control on screen (allowBelowMinimum, adminNote) would
    // otherwise fail silently: no request, no message.
    const firstMessage = Object.values(formErrors).find(
      (e): e is FieldError => typeof e?.message === "string",
    )?.message;
    setFormError(firstMessage ?? "Check the highlighted fields and try again.");
  };

  return (
    <>
      <form
        noValidate
        onSubmit={handleSubmit((data) => {
          setFormError(undefined);
          submitted.current = { schedule, quote };
          generate(data);
        }, onInvalid)}
        className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start"
      >
        <div className="min-w-0 space-y-4">
          {/* ---- 1. sailing -------------------------------------------- */}
          <AdminSection
            id="step-sailing"
            title={<StepTitle n={1} done={Boolean(schedule)}>Sailing</StepTitle>}
            description={
              schedule ? undefined : "The package, time and price come with it."
            }
            actions={
              schedule ? (
                <Button
                  ref={changeRef}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Change sailing"
                  onClick={() => setPickerOpen(true)}
                >
                  Change
                </Button>
              ) : undefined
            }
          >
            <div ref={sailingRef}>
              {schedule ? (
                <ChosenSailing schedule={schedule} />
              ) : (
                <QuickPick
                  onPick={(s) => {
                    pickSchedule(s);
                    // The tapped row unmounts; hand focus on to the next step
                    // for mouse and keyboard users. Not on touch screens, where
                    // it would throw the keyboard up over the page.
                    if (window.matchMedia("(pointer: fine)").matches) {
                      setTimeout(() => setFocus("prefillName"), 0);
                    }
                  }}
                  onBrowse={() => setPickerOpen(true)}
                  invalid={Boolean(errors.scheduleId)}
                />
              )}
              <FieldErrorText>{errors.scheduleId?.message}</FieldErrorText>
            </div>
          </AdminSection>

          {/* ---- 2. customer ------------------------------------------- */}
          <AdminSection
            id="step-customer"
            title={
              <StepTitle n={2} done={Boolean(name || phone || email)}>
                Customer
              </StepTitle>
            }
            description="Optional. Filled in on the link; the customer can change it."
          >
            {/* Three short fields: one row on a wide screen, two then one on a
                tablet, stacked on a phone. */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 xl:items-start">
              <FormField
                id="prefillName"
                label="Name"
                optional
                className="sm:col-span-2 xl:col-span-1"
                error={errors.prefillName?.message}
              >
                <Input
                  autoComplete="off"
                  autoCapitalize="words"
                  enterKeyHint="next"
                  {...register("prefillName", { setValueAs: trimmed })}
                />
              </FormField>
                <FormField
                  id="prefillPhone"
                  label="Mobile"
                  optional
                  help="Indian mobile. WhatsApp and SMS go to it."
                  error={errors.prefillPhone?.message}
                >
                  <Input
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    enterKeyHint="next"
                    {...register("prefillPhone", { setValueAs: compactPhone })}
                  />
                </FormField>
                <FormField
                  id="prefillEmail"
                  label="Email"
                  optional
                  error={errors.prefillEmail?.message}
                >
                  <Input
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    enterKeyHint="next"
                    {...register("prefillEmail", { setValueAs: trimmed })}
                  />
                </FormField>
            </div>
          </AdminSection>

          {/* ---- 3. guests and payment ---------------------------------- */}
          <AdminSection
            id="step-payment"
            title={
              <StepTitle n={3} done={adults + children > 0}>
                Guests and payment
              </StepTitle>
            }
            description="Guests are optional. Set them to quote an exact amount."
          >
            <div className="space-y-4">
              {/* Guests beside the payment choice from md: both are short, and
                  the amount under each choice updates as the guests change. */}
              <div className="grid gap-4 md:grid-cols-2 md:items-start">
              <div>
                <GuestStepperGroup className="rounded-md">
                  <GuestStepper
                    label="Adults"
                    hint="12+ years"
                    announce={false}
                    value={adults}
                    max={150}
                    onChange={(v) =>
                      setValue("prefillAdultCount", v, { shouldValidate: true })
                    }
                  />
                  <GuestStepper
                    label="Children"
                    hint="5 to 12 years"
                    announce={false}
                    value={children}
                    max={120}
                    onChange={(v) =>
                      setValue("prefillChildCount", v, { shouldValidate: true })
                    }
                  />
                  <GuestStepper
                    label="Infants"
                    hint="Under 5, not charged"
                    announce={false}
                    value={babies}
                    max={50}
                    onChange={(v) =>
                      setValue("prefillBabyCount", v, { shouldValidate: true })
                    }
                  />
                </GuestStepperGroup>

                {(
                  [
                    "prefillAdultCount",
                    "prefillChildCount",
                    "prefillBabyCount",
                  ] as const
                ).map((field) => (
                  <FieldErrorText key={field}>
                    {errors[field]?.message}
                  </FieldErrorText>
                ))}

                {overCapacity ? (
                  <Notice tone="warning" live className="mt-2">
                    {adults + children + babies} guests, but only{" "}
                    {schedule?.seatsLeft} seats left. Payment is refused if the
                    boat is over capacity.
                  </Notice>
                ) : null}
              </div>

              <ChoiceGroup
                name="paymentType"
                legend="Collect online"
                value={paymentType}
                onChange={(v) =>
                  setValue("paymentType", v, { shouldValidate: true })
                }
                error={errors.paymentType?.message}
                options={[
                  {
                    value: "ADVANCE",
                    label: (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        {DEFAULT_ADVANCE_PERCENT}% advance
                        <ToneBadge tone="brand">Recommended</ToneBadge>
                      </span>
                    ),
                    description: advanceQuote ? (
                      <span className="tabular-nums">
                        {formatPaise(advanceQuote.payableNowPaise)} now,{" "}
                        {formatPaise(advanceQuote.balancePaise)} at boarding
                      </span>
                    ) : (
                      "Half now, the rest collected at boarding."
                    ),
                  },
                  {
                    value: "FULL",
                    label: "Full amount",
                    description: fullQuote ? (
                      <span className="tabular-nums">
                        {formatPaise(fullQuote.payableNowPaise)} now, nothing at
                        boarding
                      </span>
                    ) : (
                      "Everything now, nothing at boarding."
                    ),
                  },
                ]}
              />
              </div>

              <fieldset className="min-w-0">
                <legend className="text-sm font-medium leading-none">
                  Link expires after
                </legend>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  value={String(expiryHours)}
                  onValueChange={(v) => {
                    // Radix clears the value when the active item is pressed again.
                    if (v) setValue("expiryHours", Number(v), { shouldValidate: true });
                  }}
                  aria-describedby="expiry-help"
                  className="mt-2 grid grid-cols-3 gap-2 sm:inline-grid sm:w-auto"
                >
                  {EXPIRY_CHOICES.map((c) => (
                    <ToggleGroupItem
                      key={c.hours}
                      value={String(c.hours)}
                      className="bg-card px-4 transition-colors duration-150 data-[state=on]:border-primary/50 data-[state=on]:bg-brand-subtle data-[state=on]:text-brand-subtle-foreground"
                    >
                      {c.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <p
                  id="expiry-help"
                  className="mt-1 text-pretty text-[0.8125rem] leading-5 text-muted-foreground"
                >
                  Cut short automatically at the booking cut-off before
                  departure.
                </p>
                <FieldErrorText>{errors.expiryHours?.message}</FieldErrorText>
              </fieldset>
            </div>
          </AdminSection>
        </div>

        <BookingLinkSummary
          schedule={schedule}
          name={name}
          phone={phone}
          email={email}
          adults={adults}
          kids={children}
          babies={babies}
          paymentType={paymentType}
          expiryHours={expiryHours}
          quote={quote}
          gstRate={gstRate}
          quotePending={quotePending}
          pending={isPending}
          error={formError}
        />
      </form>

      <SelectScheduleDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        selected={schedule}
        onSelect={(s) => {
          pickedInDialog.current = true;
          pickSchedule(s);
          clearErrors("scheduleId");
        }}
        onCloseAutoFocus={(event) => {
          if (!pickedInDialog.current) return; // dismissed: back to its trigger
          pickedInDialog.current = false;
          // Picked: the trigger ("Search all sailings") has unmounted, so
          // Radix would drop focus on <body>. Move on to the customer's name
          // with a mouse or keyboard; on a touch screen land on "Change"
          // instead, so the on-screen keyboard does not jump up.
          event.preventDefault();
          if (window.matchMedia("(pointer: fine)").matches) {
            setFocus("prefillName");
          } else {
            changeRef.current?.focus();
          }
        }}
      />
    </>
  );
}

/**
 * Section title with its place in the sequence. The number turns into a tick
 * once the step holds something, so the operator sees at a glance what is set.
 */
function StepTitle({
  n,
  done,
  children,
}: {
  n: number;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        aria-hidden
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums transition-colors duration-150",
          done
            ? "bg-success-subtle text-success-text"
            : "bg-muted text-muted-foreground",
        )}
      >
        {done ? <Check className="size-3.5" /> : n}
      </span>
      {children}
    </span>
  );
}

function ChosenSailing({ schedule }: { schedule: TSelectableSchedule }) {
  const pkg = schedule.Package;
  return (
    <div className="min-w-0">
      <p className="font-medium">{pkg?.title ?? "Untitled package"}</p>
      <p className="mt-0.5 text-sm tabular-nums">
        {sailingDayLabel(scheduleDayKey(schedule))},{" "}
        {formatIstRange(schedule.startsAt, schedule.endsAt)}
      </p>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] leading-5 text-muted-foreground">
        <SeatsLeft seatsLeft={schedule.seatsLeft} />
        <span className="tabular-nums">
          {formatPaise(pkg?.adultPrice ?? 0)} adult,{" "}
          {formatPaise(pkg?.childPrice ?? 0)} child, before GST
        </span>
      </p>
    </div>
  );
}

/**
 * The next few bookable sailings, one tap each: most calls are about today or
 * the next couple of days. Everything else is one step away in the picker,
 * which searches and filters. Shares the picker's query, so opening it later
 * costs no request.
 */
function QuickPick({
  onPick,
  onBrowse,
  invalid,
}: {
  onPick: (s: TSelectableSchedule) => void;
  onBrowse: () => void;
  invalid: boolean;
}) {
  const { schedules, isLoading, error, refetch, isRefetching } =
    useSelectableSchedules(true);
  const today = istToday();
  const soonest = schedules
    .filter((s) => s.seatsLeft > 0)
    .slice(0, QUICK_PICK_COUNT);

  if (isLoading) {
    return (
      <div className="divide-y rounded-md border" aria-busy>
        {Array.from({ length: QUICK_PICK_COUNT }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2.5">
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-28" />
            </div>
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        description={error.message}
        onRetry={() => refetch()}
        retrying={isRefetching}
      />
    );
  }

  if (soonest.length === 0) {
    return (
      <EmptyState
        icon={CalendarRange}
        title={
          schedules.length ? "Every upcoming sailing is full" : "No upcoming sailings"
        }
        description="A payment link needs an open sailing with a package. Add one on the schedule first."
        action={
          <Button asChild variant="outline">
            <Link href="/admin/schedule">Open schedule</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div>
      <p className="mb-2 text-sm font-medium" id="quick-pick-label">
        Next sailings
      </p>
      <ul
        aria-labelledby="quick-pick-label"
        className={cn(
          "divide-y overflow-hidden rounded-md border",
          invalid && "border-destructive",
        )}
      >
        {soonest.map((s) => (
          <li key={s.id}>
            <ScheduleOption schedule={s} showDay today={today} onSelect={onPick} />
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="ghost"
        className="-ml-3 mt-2 text-brand hover:text-brand"
        onClick={onBrowse}
      >
        Search all sailings
        <ChevronRight className="ml-1 size-4" aria-hidden />
      </Button>
    </div>
  );
}
