"use client";
import { istToday, type IstDayKey } from "@/lib/datetime";

import { trpc } from "@/app/_trpc/client";
import PackageScheduleDialogs from "@/components/packages/PackageScheduleDialogs";
import { Button } from "@/components/ui/button";
import {
  useClientSelector,
  useClientStore,
} from "@/hooks/clientStore/clientReducers";
import { setSailing } from "@/lib/features/client/packageClientSlice";
import { openRazorpayCheckout } from "@/lib/razorpay/openCheckout";
import { ParseScheduleConflicError } from "@/lib/TRPCErrorTransformer/utils";
import { cn, safeTotal } from "@/lib/utils";
import { calculateGST, GST_RATE } from "@/lib/helpers/gst";
import {
  makeOnlineBookingFormValidator,
  TOnlineBookingFormValidator,
} from "@/lib/validators/onlineBookingValidator";
import { TPackageBookingRule } from "@/lib/config/bookingConfig.types";
import { isPackageStatusSunSet } from "@/lib/validators/Package";
import { ScheduleConflictError } from "@/Types/Schedule/ScheduleConflictError";
import { zodResolver } from "@hookform/resolvers/zod";
import { $Enums } from "@prisma/client";
import { TRPCClientError } from "@trpc/client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useGoogleReCaptcha } from "react-google-recaptcha-v3";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import BookingFormCalender from "./BookingFormCalender";
import BookingFormCard from "./BookingFormCard";
import ColorRepresentationInfo from "./ColorRepresentationInfo";
import SelectedSailingCard from "./selected-sailing-card";

type TPackageForm = {
  packageId: string;
  packageCategory: $Enums.PACKAGE_CATEGORY;
  adultPrice: number;
  childPrice: number;
  type?: "modal" | undefined;
  defaultDate?: IstDayKey;
  /**
   * `?scheduleId=` — the sailing on `defaultDate` a search result linked to.
   * Seeded with the date so a link to the 17:30 sailing does not land on the
   * day's 09:00 one.
   */
  defaultScheduleId?: string;
  /**
   * This package's resolved booking rule, read on the server and threaded down.
   * The form resolver is built from it so the party-size minimum and the boat
   * capacity shown to the customer match what the server will enforce.
   */
  bookingRule: TPackageBookingRule;
};

export default function PackageFormN({
  packageId,
  packageCategory,
  adultPrice,
  childPrice,
  type,
  defaultDate,
  defaultScheduleId,
  bookingRule,
}: TPackageForm) {
  const store = useClientStore();
  const router = useRouter();
  const initialized = useRef(false);

  if (!initialized.current) {
    if (defaultDate?.length) {
      store.dispatch(
        setSailing({
          day: defaultDate,
          scheduleId: defaultScheduleId ?? null,
        }),
      );
    }
    initialized.current = true;
  }

  const [ScheduleError, setScheduleError] =
    useState<ScheduleConflictError | null>(null);

  /** null when this package sails with any party size. */
  const minGuestsForNewSchedule = bookingRule.minNewBookingCount;

  const [isOpen, setIsOpen] = useState(false);
  const date = useClientSelector((state) => state.package.date);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, dirtyFields },
    watch,
    getValues,
    setValue,
  } = useForm<TOnlineBookingFormValidator>({
    resolver: zodResolver(makeOnlineBookingFormValidator(bookingRule)),
    defaultValues: {
      numOfAdults: 0,
      numOfChildren: 0,
      numOfBaby: 0,
      packageId: packageId,
      selectedScheduleDate:
        defaultDate ?? istToday(),
      packageCategory: packageCategory,
    },
  });

  /**
   * Stable identities on purpose: BookingFormCalender derives `scheduleId` in an
   * effect keyed on these, so a fresh closure each render would loop forever.
   * RHF's `setValue` is itself stable.
   */
  const setFormDateValue = useCallback(
    (value: string) => setValue("selectedScheduleDate", value),
    [setValue],
  );

  const setScheduleId = useCallback(
    (value: string | undefined) => setValue("scheduleId", value),
    [setValue],
  );

  /**
   * The date the customer looks at comes from the store; the date that actually
   * gets submitted lives in this form. The two were seeded independently —
   * `defaultValues` falls back to today whenever no `defaultDate` prop is given —
   * and only a calendar click ever reconciled them.
   *
   * That store is mounted on the (user) layout, so a date picked on one package
   * page survives navigation to another (the navbar, the carousel and the
   * conflict dialog all link without `?selectedDate=`). A fresh form would mount
   * defaulted to today while the pill and the calendar still showed the carried
   * date, and nothing prompted the customer to re-pick — so they paid for a date
   * they were never shown. Mirroring the store here makes the displayed date the
   * submitted date on every path; on the normal click path the two already agree,
   * so this is a no-op.
   */
  useEffect(() => {
    if (date) setFormDateValue(date);
  }, [date, setFormDateValue]);

  const utils = trpc.useUtils();
  const { mutate: releaseHold } = trpc.user.releaseCheckoutHold.useMutation({
    // The calendar's seat counts include this hold until it is released.
    onSettled: () => utils.user.getSchedulesByPackageIdAndDate.invalidate(),
  });

  const { mutate: CreateRazorPayIntent, isPending } =
    trpc.user.createRazorPayIntent.useMutation({
      onMutate() {
        toast.loading("Confirming Schedule...");
      },
      async onSuccess(res, variables) {
        toast.dismiss();
        await openRazorpayCheckout({
          order: res.order,
          bookingId: res.bookingId,
          // From the form, not the order notes: notes now carry only
          // { v, bookingId }. The customer's name was never Razorpay's to
          // hold, and reading it back was a round trip through a third party
          // for a value already in hand.
          customerName: variables.name,
          customerPhone: res?.phone,
          customerEmail: res?.email,
          onPaid(bookingId) {
            router.push(`/success?b_id=${encodeURIComponent(bookingId)}`);
          },
          releaseHold,
          onDismiss() {
            toast("Payment cancelled — your seats aren't booked yet.", {
              icon: "⚠️",
            });
          },
          // A declined card, or a checkout that could not open at all. Both used
          // to fall through to the "cancelled" toast above, which told the
          // customer they had changed their mind when the bank had refused.
          onFailed(reason) {
            toast.error(reason);
          },
        });
      },
      onError(error, variables, context) {
        toast.dismiss();
        if (
          error instanceof TRPCClientError &&
          error.data?.code === "CONFLICT"
        ) {
          try {
            const message = error.message;
            const ParsedMessage = ParseScheduleConflicError(message);
            if (!ParsedMessage) {
              toast.error(message, {
                duration: 6000,
                ariaProps: {
                  "aria-live": "polite",
                  role: "alert",
                },
              });
              return;
            }
            toast.error(ParsedMessage?.message, {
              duration: 6000,
              ariaProps: {
                "aria-live": "polite",
                role: "alert",
              },
            });
            setIsOpen(true);
            setScheduleError(ParsedMessage);
            return;
          } catch (error) {
            toast.error("something went wrong");
            return;
          }
        }
        if (error instanceof TRPCClientError) {
          toast.error(error.message, {
            duration: 6000,
            ariaProps: {
              "aria-live": "polite",
              role: "alert",
            },
          });
        }
      },
    });
  const { executeRecaptcha } = useGoogleReCaptcha();

  async function onSubmit(data: TOnlineBookingFormValidator) {
    try {
      if (typeof executeRecaptcha === "undefined") {
        toast.error(
          "Recaptcha hasn't Loaded,Please turn on script or Try again",
        );
        return;
      }
      const token = await executeRecaptcha("OrderSubmitted");
      if (!token || !token.length) {
        toast.error("Recaptcha has not loaded Yet");
        return;
      }
      CreateRazorPayIntent({ ...data, token });
    } catch (error) {
      console.log(error);
      if (error instanceof zodResolver) {
        console.log("Validation error has occured");
      }
      toast.error("Something unexpected happened");
    }
  }

  const numofAdults = watch("numOfAdults");
  const numOfChild = watch("numOfChildren");
  const numOfInfant = watch("numOfBaby");

  const { data: taxConfig } = trpc.admin.taxConfig.getPublicTaxConfig.useQuery(
    undefined,
    {
      staleTime: 5 * 60 * 1000,
    },
  );
  const gstRate = taxConfig?.gstRate ?? GST_RATE;
  const baseFare =
    numofAdults * (adultPrice / 100) + numOfChild * (childPrice / 100);
  const gstBreakdown = calculateGST(baseFare, gstRate);
  const total = gstBreakdown.totalAmount;

  return (
    <article className="flex flex-col pt-3  items-center justify-center pb-5 w-full">
      <p
        className={cn("font-bold text-xl py-1", {
          "pb-5 font-bold text-xl": type === "modal",
        })}
      >
        Check Cruise
        <span className="text-red-500 "> Availability </span>
      </p>
      <form
        onSubmit={handleSubmit(onSubmit)}
        className={cn("flex flex-col items-center w-full justify-center")}
      >
        <SelectedSailingCard
          packageId={packageId}
          className={cn({ hidden: type })}
        />
        <BookingFormCalender
          setFormDateValue={setFormDateValue}
          setScheduleId={setScheduleId}
          packageId={packageId}
          packageCategory={packageCategory}
          bookingRule={bookingRule}
          {...(type === "modal" && { popoverCalender: true, className: "" })}
        />
        <div
          className={cn(
            "flex flex-col items-center justify-center gap-2 mt-2 ",
          )}
        >
          <div className="flex gap-2">
            <div
              className={cn({
                hidden: isPackageStatusSunSet({
                  packageStatus: packageCategory,
                }),
              })}
            >
              <ColorRepresentationInfo
                className={cn("bg-green-500 ")}
                title="Available"
              />
            </div>
            <div
              className={cn("hidden", {
                block: isPackageStatusSunSet({
                  packageStatus: packageCategory,
                }),
              })}
            >
              <ColorRepresentationInfo
                className={cn("bg-green-500 ")}
                title="Available"
              />
            </div>
            <div>
              <ColorRepresentationInfo
                className="bg-red-500"
                title="Blocked / Full"
              />
            </div>
          </div>
          {/*
           * Only shown when this cruise actually has a party-size floor. The
           * copy used to be a hardcoded "25" while the enforced number was 30.
           */}
          {minGuestsForNewSchedule !== null ? (
            <div>
              <ColorRepresentationInfo
                containerClass="max-w-[200px] gap-1 text-blue-600"
                className={cn(
                  "bg-white border mt-1 self-start  flex-shrink-0 border-black rounded-sm",
                )}
                title={`Rest of the days requires ${minGuestsForNewSchedule} guests to book`}
              />
            </div>
          ) : null}
        </div>
        {type ? null : <div className="m-7 h-[1px] w-[100%] bg-gray-300" />}

        <BookingFormCard
          getValues={getValues}
          setValues={setValue}
          watch={watch}
          register={register}
          errors={errors}
          adultPrice={adultPrice / 100}
          childPrice={childPrice / 100}
          maxBoatSeat={bookingRule.maxBoatSeat}
          className={cn("", { "": type === "modal" })}
        />
        <div className={cn("flex flex-col w-full mt-3 items-center gap-3")}>
          <div className="w-full max-w-sm px-4 space-y-1">
            <div className="flex justify-between text-xs text-gray-600">
              <span>Base Fare</span>
              <span>₹{safeTotal(baseFare)}</span>
            </div>
            <div className="flex justify-between text-xs text-gray-600">
              <span>GST ({gstRate}%)</span>
              <span>₹{safeTotal(gstBreakdown.gstAmount)}</span>
            </div>
            <div className="h-[1px] bg-gray-300 my-1" />
            <div className="flex justify-between items-center">
              <p className="text-sm font-medium">Total</p>
              <p className="text-2xl font-semibold">₹{safeTotal(total)}</p>
            </div>
          </div>
          <div>
            <Button
              type="submit"
              className="w-full text-white"
              variant={"default"}
              disabled={isSubmitting || isPending}
            >
              Pay Now
            </Button>
          </div>
        </div>
      </form>
      <PackageScheduleDialogs
        ScheduleError={ScheduleError}
        isOpen={isOpen}
        selectedDate={new Date(getValues("selectedScheduleDate"))}
        setIsOpen={setIsOpen}
      />
    </article>
  );
}
