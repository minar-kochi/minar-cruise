"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  ErrorState,
  FormField,
  SaveBar,
  SectionSkeleton,
} from "@/components/admin/ui";
import { Input } from "@/components/ui/input";
import {
  BookingConfigValidator,
  TBookingConfigValidator,
} from "@/lib/validators/BookingConfigValidator";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { FieldErrors, useForm } from "react-hook-form";
import toast from "react-hot-toast";

export default function BookingConfigForm() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch, isRefetching } =
    trpc.admin.bookingConfig.getBookingConfig.useQuery();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<TBookingConfigValidator>({
    resolver: zodResolver(BookingConfigValidator),
    defaultValues: {
      maxBoatSeat: 150,
      defaultMinLeadTimeHours: 2,
      defaultMinNewBookingCount: 30,
    },
  });

  useEffect(() => {
    if (!data) return;
    reset({
      maxBoatSeat: data.maxBoatSeat,
      defaultMinLeadTimeHours: data.defaultMinLeadTimeHours,
      defaultMinNewBookingCount: data.defaultMinNewBookingCount,
    });
  }, [data, reset]);

  const {
    mutate: updateBookingConfig,
    isPending,
    error: saveError,
  } = trpc.admin.bookingConfig.updateBookingConfig.useMutation({
    onError(error) {
      toast.error(error.message, { duration: 6000 });
    },
    async onSuccess() {
      toast.success("Booking rules saved. Public pages refreshed.");
      await utils.admin.bookingConfig.getBookingConfig.invalidate();
    },
  });

  if (isLoading) {
    return <SectionSkeleton rows={3} />;
  }

  // Never show the form over the hard-coded defaults: saving them would
  // silently overwrite the real settings.
  if (error && !data) {
    return (
      <div className="rounded-lg border bg-card">
        <ErrorState
          title="Couldn't load the booking rules"
          description={error.message}
          onRetry={() => refetch()}
          retrying={isRefetching}
        />
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={handleSubmit(
        (values) => updateBookingConfig(values),
        (formErrors: FieldErrors<TBookingConfigValidator>) => {
          console.warn("[booking-config] validation failed", formErrors);
          toast.error("Check the highlighted fields and try again.", {
            duration: 5000,
          });
        },
      )}
    >
      <AdminSection
        title="Package defaults"
        description="Every package uses these unless it sets its own. Existing bookings are unaffected."
      >
        {/* Three short numbers: one row from lg instead of a narrow column. */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:items-start">
          <FormField
            id="maxBoatSeat"
            label="Boat capacity"
            suffix="seats"
            help="Seats left is this minus bookings."
            error={errors.maxBoatSeat?.message}
          >
            <Input
              type="number"
              inputMode="numeric"
              className="w-28"
              {...register("maxBoatSeat", { valueAsNumber: true })}
            />
          </FormField>

          <FormField
            id="defaultMinLeadTimeHours"
            label="Booking closes"
            suffix="hours before"
            help="Before departure."
            error={errors.defaultMinLeadTimeHours?.message}
          >
            <Input
              type="number"
              inputMode="decimal"
              step="0.5"
              className="w-28"
              {...register("defaultMinLeadTimeHours", { valueAsNumber: true })}
            />
          </FormField>

          <FormField
            id="defaultMinNewBookingCount"
            label="Minimum guests"
            suffix="guests"
            help="To open a new sailing on an unscheduled date."
            error={errors.defaultMinNewBookingCount?.message}
          >
            <Input
              type="number"
              inputMode="numeric"
              className="w-28"
              {...register("defaultMinNewBookingCount", {
                valueAsNumber: true,
              })}
            />
          </FormField>
        </div>
      </AdminSection>

      <SaveBar
        pending={isPending}
        dirty={isDirty}
        error={saveError?.message}
        label="Save defaults"
      />
    </form>
  );
}
