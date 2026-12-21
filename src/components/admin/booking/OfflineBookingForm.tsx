"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import {
  offlineBookingFormSchema,
  TOfflineBookingFormSchema,
} from "@/lib/validators/offlineBookingValidator";
import { trpc } from "@/app/_trpc/client";
import toast from "react-hot-toast";
import { TGetBookedDetails } from "@/db/data/dto/booking";
import { useRouter } from "next/navigation";
import { isProd, sleep } from "@/lib/utils";
import PrefillButton from "./PrefillButton";
import { AdminSection, FormField, SaveBar } from "@/components/admin/ui";

/**
 * One form for both a new offline booking (ADD) and editing one (UPDATE).
 * The type picks the mutation; the fields are the same.
 */

type TOfflineBookingForm = {
  // remove "?"  after fixing on other pages.
  type: "ADD" | "UPDATE";
  scheduleId: string;
  // accept a booking data
  prefillData?: TGetBookedDetails;
};

export default function OfflineBookingForm({
  scheduleId,
  type,
  prefillData,
}: TOfflineBookingForm) {
  const { invalidate: InvalidateBookingSchedule } =
    trpc.useUtils().admin.booking;
  const {
    mutate: createOfflineBooking,
    isPending: isLoading,
    error: createError,
  } = trpc.admin.booking.createNewOfflineBooking.useMutation({
    onMutate() {
      toast.loading(`Adding booking`);
    },
    async onSuccess() {
      toast.dismiss();
      reset();
      toast.success("Booking added.");
      await InvalidateBookingSchedule(undefined, {
        type: "all",
      });
      /**@todo remove this and add infinity table in booking page. */
      await sleep(1000);
      router.prefetch(`/admin/booking/view/${scheduleId}`);
      router.push(`/admin/booking/view/${scheduleId}`);
    },
    onError(error) {
      toast.dismiss();
      toast.error(error.message);
    },
  });
  const router = useRouter();
  const {
    mutate: mutateUpdatedBooking,
    isPending: isUpdatingLoading,
    error: updateError,
  } = trpc.admin.booking.updateOfflineBooking.useMutation({
    onMutate() {
      toast.loading(`Saving booking`);
    },
    async onSuccess(data) {
      await InvalidateBookingSchedule(undefined, {
        type: "all",
      });
      toast.dismiss();
      toast.success("Booking updated.");
      await InvalidateBookingSchedule(undefined, {
        type: "all",
      });

      router.prefetch(`/admin/booking/view/${scheduleId}`);
      router.push(`/admin/booking/view/${scheduleId}`);
    },
    onError(error) {
      toast.dismiss();
      toast.error(error.message);
    },
  });

  const onSubmit = (data: TOfflineBookingFormSchema) => {
    if (type === "ADD") {
      createOfflineBooking(data);
      return;
    }
    if (!prefillData?.id) {
      toast.error(
        "Refresh the page, or open the booking again from its sailing.",
      );
      return;
    }
    if (!isDirty) {
      toast.error("Nothing has changed yet.");
      return;
    }
    mutateUpdatedBooking({
      bookingId: prefillData.id,
      ...data,
    });
  };
  const {
    handleSubmit,
    register,
    formState: { errors, isSubmitting, isDirty },
    reset,
    setValue,
  } = useForm<TOfflineBookingFormSchema>({
    resolver: zodResolver(offlineBookingFormSchema),
    defaultValues: {
      /**allow to use the value to be included on the server send id */
      schedule: scheduleId,
      // prefill the data that is passed
      adultCount: prefillData?.numOfAdults,
      childCount: prefillData?.numOfChildren,
      description: prefillData?.description,
      // `payment` is null until the booking is paid for, so these land on
      // undefined: the same blank fields the ADD case already renders.
      discount: prefillData?.payment?.discount,
      advanceAmount: prefillData?.payment?.advancePaid,
      babyCount: prefillData?.numOfBaby,
      billAmount: prefillData?.payment?.totalAmount,
      paymentMode: prefillData?.payment?.modeOfPayment,
      email: prefillData?.user.email ?? undefined,
      name: prefillData?.user.name,
      phone: prefillData?.user.contact ?? undefined,
    },
  });

  // Ties an error message to its field for the FormField below.
  const err = (key: keyof TOfflineBookingFormSchema) =>
    errors[key]?.message ? `${errors[key]?.message}` : undefined;
  // The server's refusal stays on screen next to the button, not only in a toast.
  const serverError =
    type === "ADD" ? createError?.message : updateError?.message;

  const count = (
    key: "adultCount" | "childCount" | "babyCount",
    label: string,
    help?: string,
  ) => (
    <FormField id={key} label={label} help={help} error={err(key)}>
      <Input
        type="number"
        inputMode="numeric"
        min={0}
        {...register(key, { valueAsNumber: true })}
      />
    </FormField>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      {type === "ADD" && !isProd ? (
        <div className="flex justify-end">
          <PrefillButton setValue={setValue} />
        </div>
      ) : null}

      {/* Two columns from lg (who is coming | what they paid), so a wide
          screen holds the whole booking without scrolling. One column, in
          the same order, below that. */}
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <AdminSection title="Guest and party">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField id="name" label="Name" error={err("name")}>
                <Input autoComplete="off" required {...register("name")} />
              </FormField>
              <FormField id="phone" label="Phone" optional error={err("phone")}>
                <Input type="tel" inputMode="tel" {...register("phone")} />
              </FormField>
            </div>
            <FormField
              id="email"
              label="Email"
              optional
              help="The confirmation email goes here."
              error={err("email")}
            >
              <Input type="email" {...register("email")} />
            </FormField>
            {/* Three short counts: side by side even on a phone, one glance. */}
            <div className="grid grid-cols-3 gap-3 sm:gap-4">
              {count("adultCount", "Adults")}
              {count("childCount", "Children")}
              {count("babyCount", "Infants", "Under 5, no seat.")}
            </div>
          </div>
        </AdminSection>

        <AdminSection title="Payment">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id="billAmount"
                label="Total fare"
                prefix="₹"
                error={err("billAmount")}
              >
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  {...register("billAmount", { valueAsNumber: true })}
                />
              </FormField>
              <FormField
                id="advanceAmount"
                label="Advance received"
                prefix="₹"
                error={err("advanceAmount")}
              >
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  {...register("advanceAmount", { valueAsNumber: true })}
                />
              </FormField>
              <FormField
                id="discount"
                label="Discount"
                prefix="₹"
                error={err("discount")}
              >
                <Input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  defaultValue={0}
                  {...register("discount", { valueAsNumber: true })}
                />
              </FormField>
              <FormField
                id="paymentMode"
                label="Paid via"
                help="GPAY, CASH, PAYTM..."
                error={err("paymentMode")}
              >
                <Input {...register("paymentMode")} />
              </FormField>
            </div>
            <FormField
              id="description"
              label="Note"
              help="Who arranged it (e.g. Via Aslu), or anything the crew should know."
              error={err("description")}
            >
              <Textarea rows={2} {...register("description")} />
            </FormField>
          </div>
        </AdminSection>
      </div>

      {/* type="button" on Clear: inside the <form>, a Button with no type
          submits it, so "Clear form" used to fire a submit and paint every
          field red with validation errors. */}
      <SaveBar
        pending={type === "ADD" ? isLoading : isUpdatingLoading}
        disabled={type === "ADD" ? isSubmitting : !isDirty}
        dirty={type === "UPDATE" && isDirty ? true : undefined}
        error={serverError}
        label={type === "ADD" ? "Add booking" : "Save changes"}
        pendingLabel={type === "ADD" ? "Adding" : "Saving"}
        secondary={
          type === "ADD" ? (
            <Button type="button" variant="ghost" onClick={() => reset()}>
              Clear form
            </Button>
          ) : null
        }
      />
    </form>
  );
}
