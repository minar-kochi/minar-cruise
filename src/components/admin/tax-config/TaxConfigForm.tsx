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
  TaxConfigValidator,
  TTaxConfigValidator,
} from "@/lib/validators/TaxConfigValidator";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";

export default function TaxConfigForm() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch, isRefetching } =
    trpc.admin.taxConfig.getTaxConfig.useQuery();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<TTaxConfigValidator>({
    resolver: zodResolver(TaxConfigValidator),
    defaultValues: {
      gstRate: 0,
      sacCode: "",
      gstin: "",
    },
  });

  useEffect(() => {
    if (data) {
      reset({
        gstRate: data.gstRate,
        sacCode: data.sacCode,
        gstin: data.gstin,
      });
    }
  }, [data, reset]);

  const {
    mutate: updateTaxConfig,
    isPending,
    error: saveError,
  } = trpc.admin.taxConfig.updateTaxConfig.useMutation({
    onError(error) {
      toast.error(error.message);
    },
    async onSuccess() {
      toast.success("Tax settings saved.");
      await utils.admin.taxConfig.getTaxConfig.invalidate();
      await utils.admin.taxConfig.getPublicTaxConfig.invalidate();
    },
  });

  const onSubmit = (values: TTaxConfigValidator) => {
    updateTaxConfig(values);
  };

  if (isLoading) {
    return <SectionSkeleton rows={3} />;
  }

  // Never show the form over its zero defaults: saving them would set GST to 0%.
  if (error && !data) {
    return (
      <div className="rounded-lg border bg-card">
        <ErrorState
          title="Couldn't load the tax settings"
          description={error.message}
          onRetry={() => refetch()}
          retrying={isRefetching}
        />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <AdminSection
        title="Tax details"
        description="Applied to new bookings. Existing bookings keep the rate they were charged at."
      >
        {/* Three short values: one row from lg. */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 lg:items-start">
          <FormField
            id="gstRate"
            label="GST rate"
            suffix="%"
            error={errors.gstRate?.message}
          >
            <Input
              type="number"
              inputMode="decimal"
              step="0.01"
              className="tabular-nums"
              {...register("gstRate", { valueAsNumber: true })}
            />
          </FormField>

          <FormField
            id="sacCode"
            label="SAC code"
            help="Printed on tickets, e.g. 998555."
            error={errors.sacCode?.message}
          >
            <Input
              inputMode="numeric"
              className="tabular-nums"
              {...register("sacCode")}
            />
          </FormField>

          <FormField
            id="gstin"
            label="GSTIN"
            help="15 characters, saved in capitals."
            error={errors.gstin?.message}
          >
            <Input
              className="uppercase"
              autoComplete="off"
              spellCheck={false}
              {...register("gstin", {
                setValueAs: (v) =>
                  typeof v === "string" ? v.toUpperCase() : v,
              })}
            />
          </FormField>
        </div>
      </AdminSection>

      <SaveBar
        pending={isSubmitting || isPending}
        dirty={isDirty}
        error={saveError?.message}
        label="Save tax settings"
      />
    </form>
  );
}
