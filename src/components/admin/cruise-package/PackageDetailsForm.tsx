"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  FormError,
  FormField,
  SectionSkeleton,
} from "@/components/admin/ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatPrice } from "@/lib/utils";
import {
  PackageDetailsValidator,
  TPackageDetailsValidator,
} from "@/lib/validators/PackageContentValidator";
import { istMinutesFromInput, istMinutesToInput } from "@/lib/datetime";
import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useMemo } from "react";
import { Controller, useForm, type FieldErrors } from "react-hook-form";
import { returnTimeHelp } from "./packageLabels";
import {
  DurationPresets,
  PackageTabError,
  RUPEE_INPUT,
} from "./PackageFormParts";
import {
  useEditorSection,
  usePackageEditorActions,
  type SectionSave,
} from "./PackageEditorContext";

function firstErrorMessage(errors: FieldErrors<TPackageDetailsValidator>) {
  const first = Object.values(errors).find(
    (e) => typeof e?.message === "string",
  );
  return (first?.message as string | undefined) ?? "Check the highlighted fields.";
}

export default function PackageDetailsForm({
  packageId,
}: {
  packageId: string;
}) {
  const utils = trpc.useUtils();
  const actions = usePackageEditorActions();
  const {
    data,
    isLoading,
    error: loadError,
    refetch,
    isRefetching,
  } = trpc.admin.packages.getPackageContent.useQuery({
    id: packageId,
  });

  const {
    control,
    register,
    handleSubmit,
    reset,
    watch,
    getValues,
    setValue,
    formState: { errors, dirtyFields },
  } = useForm<TPackageDetailsValidator>({
    resolver: zodResolver(PackageDetailsValidator),
    defaultValues: {
      id: packageId,
      title: "",
      description: "",
      adultPrice: 0,
      childPrice: 0,
      duration: 120,
      startMinutesIst: 540,
    },
  });

  // Only the columns this form edits. Every section reads the same query and
  // every save invalidates it, so seeding from `data` itself meant saving
  // Settings re-seeded this form and threw away its unsaved edits. Keyed on
  // the serialised slice, the effect below runs only when THESE values change.
  //
  // Every field the validator requires must appear here: `reset(values)`
  // REPLACES form state rather than merging, so a field omitted becomes
  // `undefined` and fails validation with no visible cause.
  const savedJson = data
    ? JSON.stringify({
        id: data.id,
        title: data.title,
        description: data.description,
        // Stored in paise, edited in rupees.
        adultPrice: formatPrice(data.adultPrice),
        childPrice: formatPrice(data.childPrice),
        duration: data.duration,
        startMinutesIst: data.startMinutesIst,
      })
    : null;
  const saved = useMemo(
    () =>
      savedJson ? (JSON.parse(savedJson) as TPackageDetailsValidator) : null,
    [savedJson],
  );

  const dirty = Object.keys(dirtyFields).length > 0;

  useEffect(() => {
    if (!saved) return;
    // A field the admin is mid-way through editing keeps their value; the
    // rest follow the server (another admin's save, our own refetch).
    const hasEdits =
      JSON.stringify(getValues()) !== JSON.stringify(saved) &&
      Object.keys(dirtyFields).length > 0;
    reset(saved, hasEdits ? { keepDirtyValues: true } : undefined);
    // dirtyFields is read, not reacted to: only a new server slice reseeds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, reset, getValues]);

  // Feed the preview card as the admin types.
  useEffect(() => {
    if (!actions) return;
    const push = (v: {
      title?: string;
      adultPrice?: number;
      startMinutesIst?: unknown;
      duration?: number;
    }) =>
      actions.setPreview({
        title: v.title ?? "",
        adultPrice: Number.isFinite(v.adultPrice) ? Number(v.adultPrice) : 0,
        startMinutesIst:
          typeof v.startMinutesIst === "number" ? v.startMinutesIst : null,
        duration: Number.isFinite(v.duration) ? Number(v.duration) : null,
      });
    if (saved) push(getValues());
    const sub = watch((values) => push(values));
    return () => sub.unsubscribe();
  }, [actions, watch, getValues, saved]);

  const {
    mutateAsync: updateDetails,
    isPending,
    error: saveError,
  } = trpc.admin.packages.updatePackageDetails.useMutation({
    async onSuccess() {
      await utils.admin.packages.getPackageContent.invalidate({
        id: packageId,
      });
    },
  });

  const save: SectionSave = async () => {
    let result: string | null = null;
    await handleSubmit(
      async (values) => {
        try {
          await updateDetails(values);
          // Clean again, with what was just saved as the new baseline. If the
          // admin kept typing while it saved, leave the form dirty instead.
          if (JSON.stringify(getValues()) === JSON.stringify(values)) {
            reset(values);
          }
        } catch (err) {
          result = err instanceof Error ? err.message : "Save failed.";
        }
      },
      (formErrors) => {
        result = firstErrorMessage(formErrors);
      },
    )();
    return result;
  };

  useEditorSection("details", { dirty, pending: isPending }, save);

  const startMinutesIst = watch("startMinutesIst");
  const duration = watch("duration");
  const returnHelp = returnTimeHelp(startMinutesIst, duration);

  if (loadError && !data) {
    return (
      <PackageTabError
        title="Couldn't load this package's details"
        message={loadError.message}
        onRetry={() => refetch()}
        retrying={isRefetching}
      />
    );
  }

  if (isLoading) {
    return <SectionSkeleton sections={2} rows={3} />;
  }

  return (
    <form
      className="space-y-4"
      noValidate
      // Enter in a field saves the whole page, like any form.
      onSubmit={(e) => {
        e.preventDefault();
        void actions?.saveAll();
      }}
    >
      <input type="hidden" {...register("id")} />

      <AdminSection
        title="About the package"
        description="The title also appears on its cards across the site."
      >
        <div className="space-y-4">
          <FormField id="title" label="Title" error={errors.title?.message}>
            <Input autoComplete="off" {...register("title")} />
          </FormField>

          <FormField
            id="description"
            label="Description"
            help="What guests do on board, what is served and anything they should know before booking."
            error={errors.description?.message}
          >
            <Textarea rows={5} {...register("description")} />
          </FormField>
        </div>
      </AdminSection>

      <AdminSection
        title="Price and timing"
        description="Prices are per guest. Times are Kochi time (IST)."
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id="adultPrice"
              label="Adult price"
              prefix="₹"
              help="The price printed on its cards."
              error={errors.adultPrice?.message}
            >
              <Input
                {...RUPEE_INPUT}
                {...register("adultPrice", { valueAsNumber: true })}
              />
            </FormField>
            <FormField
              id="childPrice"
              label="Child price"
              prefix="₹"
              error={errors.childPrice?.message}
            >
              <Input
                {...RUPEE_INPUT}
                {...register("childPrice", { valueAsNumber: true })}
              />
            </FormField>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {/*
             * A native time input, so there is no format to get wrong. This
             * replaced a free-text box whose "6:30:AM" had to match a regex
             * exactly, and whose sibling "Returns" field was validated and
             * then discarded by the router: `duration` below is, and always
             * was, the sole source of the return time.
             */}
            <Controller
              control={control}
              name="startMinutesIst"
              render={({ field }) => (
                <FormField
                  id="startMinutesIst"
                  label="Departs"
                  suffix="IST"
                  help="Changing it also moves every upcoming sailing that uses this usual time."
                  error={errors.startMinutesIst?.message}
                >
                  <Input
                    type="time"
                    value={
                      field.value == null ? "" : istMinutesToInput(field.value)
                    }
                    onChange={(e) =>
                      field.onChange(istMinutesFromInput(e.target.value))
                    }
                    onBlur={field.onBlur}
                  />
                </FormField>
              )}
            />
            <div className="min-w-0">
              <FormField
                id="duration"
                label="Duration"
                suffix="min"
                help={returnHelp ?? "How long the boat is out, in minutes."}
                error={errors.duration?.message}
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  step="15"
                  className="tabular-nums"
                  {...register("duration", { valueAsNumber: true })}
                />
              </FormField>
              <DurationPresets
                value={duration}
                describedBy="duration-help"
                onPick={(minutes) =>
                  setValue("duration", minutes, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              />
            </div>
          </div>
        </div>
      </AdminSection>

      <FormError>{saveError?.message}</FormError>
    </form>
  );
}
