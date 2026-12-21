"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  FormField,
  SaveBar,
  ToggleList,
  ToggleRow,
} from "@/components/admin/ui";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  PACKAGE_CATEGORY_VALUES,
  PackageCreateValidator,
  TPackageCreateValidator,
} from "@/lib/validators/PackageContentValidator";
import { istMinutesFromInput, istMinutesToInput } from "@/lib/datetime";
import { zodResolver } from "@hookform/resolvers/zod";
import { Circle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import toast from "react-hot-toast";
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
  returnTimeHelp,
} from "./packageLabels";
import {
  DurationPresets,
  RUPEE_INPUT,
  toastFirstFieldError,
} from "./PackageFormParts";
import { PackagePreviewCard } from "./PackageEditorOverview";

/**
 * Title -> URL segment, in the alphabet `packageSlugSchema` accepts.
 *
 * Only a convenience: the field stays editable and the typed value wins from the
 * first keystroke, because the slug is permanent in every link already shared
 * and must never move under the admin because they fixed a typo in the title.
 */
function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export default function CreatePackageForm() {
  const router = useRouter();
  const utils = trpc.useUtils();
  // Once the admin edits the slug by hand, the title stops driving it.
  const [slugTouched, setSlugTouched] = useState(false);
  // Set once the package exists, so the leave prompt never blocks the redirect.
  const [created, setCreated] = useState(false);

  const {
    control,
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isDirty },
  } = useForm<TPackageCreateValidator>({
    resolver: zodResolver(PackageCreateValidator),
    defaultValues: {
      title: "",
      slug: "",
      description: "",
      packageCategory: "BREAKFAST",
      adultPrice: 0,
      childPrice: 0,
      duration: 120,
      startMinutesIst: 540,
      // Created hidden on purpose: see PackageCreateValidator.
      isVisible: false,
      // Where a new package has always landed: the old default type "normal"
      // put it in the carousel.
      showInCarousel: true,
      showInSpecialSection: false,
    },
  });

  const isVisible = watch("isVisible");
  const category = watch("packageCategory");
  const title = watch("title");
  const adultPrice = watch("adultPrice");
  const startMinutesIst = watch("startMinutesIst");
  const duration = watch("duration");
  const returnHelp = returnTimeHelp(startMinutesIst, duration);

  // Leaving a half-filled form: the browser's own "leave site?" prompt. The
  // editor also guards in-app links; here Cancel is the only one, and it is
  // an explicit choice.
  useEffect(() => {
    if (!isDirty || created) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty, created]);

  const {
    mutate: createPackage,
    isPending,
    error: createError,
  } = trpc.admin.packages.create.useMutation({
    onError(error) {
      toast.error(error.message, { duration: 6000 });
    },
    async onSuccess(res) {
      setCreated(true);
      toast.success("Package created. Add its images and amenities next.");
      await utils.admin.packages.invalidate();
      // Straight into the editor: a new package still needs amenities,
      // images and its booking rules, and all three live on those tabs.
      router.push(`/admin/cruise-packages/${res.id}`);
      router.refresh();
    },
  });

  // Placements are remembered while the package is unpublished; say so rather
  // than disabling them, since choosing them now is the point of this form.
  const placementNote = isVisible
    ? null
    : " Takes effect once the package is published.";

  const preview = (
    <PackagePreviewCard
      values={{
        title,
        adultPrice: Number.isFinite(adultPrice) ? adultPrice : 0,
        startMinutesIst: startMinutesIst ?? null,
        duration: Number.isFinite(duration) ? duration : null,
      }}
      imageUrl={null}
    />
  );

  return (
    <form
      noValidate
      onSubmit={handleSubmit(
        (values) => createPackage(values),
        toastFirstFieldError,
      )}
      className="lg:grid lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start lg:gap-4"
    >
      <div className="min-w-0 space-y-4">
        <AdminSection
          title="About the package"
          description="The title also appears on its cards across the site."
        >
          <div className="space-y-4">
            <FormField id="title" label="Title" error={errors.title?.message}>
              <Input
                autoComplete="off"
                {...register("title", {
                  onChange: (e) => {
                    if (!slugTouched) {
                      setValue("slug", slugify(e.target.value), {
                        shouldValidate: false,
                      });
                    }
                  },
                })}
              />
            </FormField>

            <FormField
              id="slug"
              label="Page address"
              prefix="/package/"
              error={errors.slug?.message}
              help="Filled in from the title. It can't be changed later, because links to it get shared."
            >
              <Input
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                {...register("slug", {
                  onChange: () => setSlugTouched(true),
                })}
              />
            </FormField>

            <FormField
              id="description"
              label="Description"
              help="What guests do on board, what is served and anything they should know before booking."
              error={errors.description?.message}
            >
              <Textarea rows={5} {...register("description")} />
            </FormField>

            <Controller
              control={control}
              name="packageCategory"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormField
                    id="packageCategory"
                    label="Category"
                    error={errors.packageCategory?.message}
                    help={
                      <>
                        {category ? CATEGORY_DESCRIPTIONS[category] : null}{" "}
                        Cannot be changed after the package is created.
                      </>
                    }
                  >
                    <SelectTrigger
                      className="sm:max-w-xs"
                      onBlur={field.onBlur}
                    >
                      <SelectValue placeholder="Pick a category" />
                    </SelectTrigger>
                  </FormField>
                  <SelectContent>
                    {PACKAGE_CATEGORY_VALUES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {CATEGORY_LABELS[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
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
               * The same native time input the details form uses, for the same
               * reason: a `<input type="time">` cannot produce a malformed time,
               * so there is no format left to get wrong. It also accepts any
               * minute of the day (00:00 and 23:59 included), which is what
               * `istMinutesSchema` and `Package_startMinutesIst_range` allow.
               */}
              <Controller
                control={control}
                name="startMinutesIst"
                render={({ field }) => (
                  <FormField
                    id="startMinutesIst"
                    label="Departs"
                    suffix="IST"
                    help="The usual departure. Each sailing you schedule starts here unless you change it."
                    error={errors.startMinutesIst?.message}
                  >
                    <Input
                      type="time"
                      value={
                        field.value == null
                          ? ""
                          : istMinutesToInput(field.value)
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

        <AdminSection title="Card preview" className="lg:hidden">
          <div className="max-w-xs">{preview}</div>
        </AdminSection>

        <AdminSection
          title="Visibility"
          description="New packages start hidden, so nobody books one that has no photos yet."
        >
          <ToggleList>
            <Controller
              control={control}
              name="isVisible"
              render={({ field }) => (
                <ToggleRow
                  id="isVisible"
                  label="Publish straight away"
                  description="Leave this off: add amenities and images on the next screen, then publish from there."
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              )}
            />
            <Controller
              control={control}
              name="showInCarousel"
              render={({ field }) => (
                <ToggleRow
                  id="showInCarousel"
                  label="Show in the package carousel"
                  description={`The carousel on the home page and on every package page, plus the home page's main package grid.${placementNote ?? ""}`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              )}
            />
            <Controller
              control={control}
              name="showInSpecialSection"
              render={({ field }) => (
                <ToggleRow
                  id="showInSpecialSection"
                  label="Show in Special Cruises"
                  description={`The home page's Special Cruises section, a good home for a New Year's Eve cruise.${placementNote ?? ""}`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </ToggleList>
        </AdminSection>

        <SaveBar
          pending={isPending}
          error={createError?.message}
          label={isVisible ? "Create and publish" : "Create package"}
          pendingLabel="Creating"
          secondary={
            <Link
              href="/admin/cruise-packages"
              className={buttonVariants({ variant: "ghost" })}
            >
              Cancel
            </Link>
          }
        />
      </div>

      <aside className="hidden lg:sticky lg:top-16 lg:block lg:space-y-4">
        {/* Same rail as the editor: what the card will look like, and what
            the editor asks for next. */}
        <AdminSection title="Card preview">{preview}</AdminSection>
        <AdminSection title="After you create it">
          <ol className="space-y-2 text-[0.8125rem] leading-5 text-muted-foreground">
            {NEXT_STEPS.map((step) => (
              <li key={step.label} className="flex gap-2.5">
                <Circle
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span>
                  <span className="font-medium text-foreground">
                    {step.label}
                  </span>{" "}
                  {step.detail}
                </span>
              </li>
            ))}
          </ol>
        </AdminSection>
      </aside>
    </form>
  );
}

/** What the editor asks for next, so the admin knows this is step one of a few. */
const NEXT_STEPS = [
  { label: "Amenities.", detail: "The bullet list on the package page." },
  {
    label: "Images.",
    detail: "A Featured photo for its cards, and a Thumbnail for sharing.",
  },
  {
    label: "Booking rules.",
    detail: "Which dates can be booked and when booking closes.",
  },
  { label: "Publish.", detail: "Put it on the site when it is ready." },
];
