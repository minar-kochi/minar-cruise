"use client";

import { trpc } from "@/app/_trpc/client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  PACKAGE_CATEGORY_VALUES,
  PackageCreateValidator,
  TPackageCreateValidator,
} from "@/lib/validators/PackageContentValidator";
import { istMinutesFromInput, istMinutesToInput } from "@/lib/datetime";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Control,
  Controller,
  FieldError,
  FieldErrors,
  useForm,
} from "react-hook-form";
import toast from "react-hot-toast";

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

const CATEGORY_LABELS: Record<
  (typeof PACKAGE_CATEGORY_VALUES)[number],
  string
> = {
  BREAKFAST: "Breakfast",
  LUNCH: "Lunch",
  SUNSET: "Sunset",
  DINNER: "Dinner",
  EXCLUSIVE: "Exclusive",
  CUSTOM: "Custom / special event",
};

/** The two home-page placements, as checkboxes. See PackageSettingsForm. */
function HomePlacementToggles({
  control,
}: {
  control: Control<TPackageCreateValidator>;
}) {
  const rows = [
    {
      name: "showInCarousel",
      label: "Show in the package carousel",
      help: "The carousel on the home page and on every package page, plus the home page's main package grid.",
    },
    {
      name: "showInSpecialSection",
      label: "Show in Special Cruises",
      help: "The home page's Special Cruises section — a good home for a New Year's Eve cruise.",
    },
  ] as const;
  return (
    <div className="space-y-2">
      {rows.map((row) => (
        <Controller
          key={row.name}
          control={control}
          name={row.name}
          render={({ field }) => (
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
              <Checkbox
                checked={field.value}
                onCheckedChange={(checked) => field.onChange(checked === true)}
                className="mt-0.5"
              />
              <span className="text-sm">
                {row.label}
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {row.help}
                </span>
              </span>
            </label>
          )}
        />
      ))}
    </div>
  );
}

export default function CreatePackageForm() {
  const router = useRouter();
  const utils = trpc.useUtils();
  // Once the admin edits the slug by hand, the title stops driving it.
  const [slugTouched, setSlugTouched] = useState(false);

  const {
    control,
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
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
      // Created hidden on purpose — see PackageCreateValidator.
      isVisible: false,
      // Where a new package has always landed: the old default type "normal"
      // put it in the carousel.
      showInCarousel: true,
      showInSpecialSection: false,
    },
  });

  const slug = watch("slug");

  const { mutate: createPackage, isPending } =
    trpc.admin.packages.create.useMutation({
      onError(error) {
        toast.error(error.message, { duration: 6000 });
      },
      async onSuccess(res) {
        toast.success("Package created — add its images and amenities next");
        await utils.admin.packages.invalidate();
        // Straight into the editor: a new package still needs amenities,
        // images and its booking rules, and all three live on those tabs.
        router.push(`/admin/cruise-packages/${res.id}`);
        router.refresh();
      },
    });

  return (
    <form
      className="mx-auto max-w-2xl"
      onSubmit={handleSubmit(
        (values) => createPackage(values),
        (formErrors: FieldErrors<TPackageCreateValidator>) => {
          const first = Object.values(formErrors).find(
            (e): e is FieldError => typeof e?.message === "string",
          )?.message;
          toast.error(first ?? "Please check the highlighted fields.", {
            duration: 5000,
          });
        },
      )}
    >
      <Card>
        <CardHeader>
          <CardTitle>New package</CardTitle>
          <CardDescription>
            Creates the package together with its SEO entry, an empty amenities
            list and a food menu. Amenities, images and booking rules are set
            afterwards on the package&apos;s own tabs.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div>
            <Label htmlFor="title">Title</Label>
            <Input
              id="title"
              className="mt-1.5"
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
            <p
              className={cn("mt-1 min-h-4 text-sm text-red-500", {
                hidden: !errors.title,
              })}
            >
              {errors.title?.message}
            </p>
          </div>

          <div>
            <Label htmlFor="slug">URL slug</Label>
            <Input
              id="slug"
              className="mt-1.5"
              placeholder="sunset-cruise"
              {...register("slug", {
                onChange: () => setSlugTouched(true),
              })}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              The package will live at <code>/package/{slug || "…"}</code>. This
              cannot be changed from the dashboard afterwards, so get it right
              now.
            </p>
            <p
              className={cn("mt-1 min-h-4 text-sm text-red-500", {
                hidden: !errors.slug,
              })}
            >
              {errors.slug?.message}
            </p>
          </div>

          <div>
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              rows={6}
              className="mt-1.5"
              {...register("description")}
            />
            <p
              className={cn("mt-1 min-h-4 text-sm text-red-500", {
                hidden: !errors.description,
              })}
            >
              {errors.description?.message}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="adultPrice">Adult price (₹)</Label>
              <Input
                id="adultPrice"
                type="number"
                step="0.01"
                className="mt-1.5"
                {...register("adultPrice", { valueAsNumber: true })}
              />
              <p
                className={cn("mt-1 min-h-4 text-sm text-red-500", {
                  hidden: !errors.adultPrice,
                })}
              >
                {errors.adultPrice?.message}
              </p>
            </div>

            <div>
              <Label htmlFor="childPrice">Child price (₹)</Label>
              <Input
                id="childPrice"
                type="number"
                step="0.01"
                className="mt-1.5"
                {...register("childPrice", { valueAsNumber: true })}
              />
              <p
                className={cn("mt-1 min-h-4 text-sm text-red-500", {
                  hidden: !errors.childPrice,
                })}
              >
                {errors.childPrice?.message}
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="startMinutesIst">Departs (IST)</Label>
              {/*
               * The same native time input the details form uses, for the same
               * reason: a `<input type="time">` cannot produce a malformed time,
               * so there is no format left to get wrong. It also accepts any
               * minute of the day — 00:00 and 23:59 included, which is what
               * `istMinutesSchema` and `Package_startMinutesIst_range` allow.
               */}
              <Controller
                control={control}
                name="startMinutesIst"
                render={({ field }) => (
                  <Input
                    id="startMinutesIst"
                    type="time"
                    className="mt-1.5"
                    value={
                      field.value == null ? "" : istMinutesToInput(field.value)
                    }
                    onChange={(e) =>
                      field.onChange(istMinutesFromInput(e.target.value))
                    }
                    onBlur={field.onBlur}
                  />
                )}
              />
              <p
                className={cn("mt-1 min-h-4 text-sm text-red-500", {
                  hidden: !errors.startMinutesIst,
                })}
              >
                {errors.startMinutesIst?.message}
              </p>
            </div>

            <div>
              <Label htmlFor="duration">Duration (minutes)</Label>
              <Input
                id="duration"
                type="number"
                step="15"
                placeholder="120"
                className="mt-1.5"
                {...register("duration", { valueAsNumber: true })}
              />
              <p
                className={cn("mt-1 min-h-4 text-sm text-red-500", {
                  hidden: !errors.duration,
                })}
              >
                {errors.duration?.message}
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="packageCategory">Package category</Label>
              <Controller
                control={control}
                name="packageCategory"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="packageCategory" className="mt-1.5">
                      <SelectValue placeholder="Pick a category" />
                    </SelectTrigger>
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
              <p className="mt-1 text-xs text-muted-foreground">
                <code>Exclusive</code> packages are private charters and are not
                sold online. Use <code>Custom / special event</code> for anything
                else — a New Year&apos;s Eve cruise, say — then choose on its
                Settings tab whether it sells online and on which dates.
              </p>
              <p
                className={cn("mt-1 min-h-4 text-sm text-red-500", {
                  hidden: !errors.packageCategory,
                })}
              >
                {errors.packageCategory?.message}
              </p>
            </div>
          </div>

          <Controller
            control={control}
            name="isVisible"
            render={({ field }) => (
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(checked) => field.onChange(checked === true)}
                  className="mt-0.5"
                />
                <span className="text-sm">
                  Publish straight away
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    Leave this off while the package has no images or amenities.
                    You can publish it any time from its Settings tab.
                  </span>
                </span>
              </label>
            )}
          />

          <HomePlacementToggles control={control} />

          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                Creating
              </>
            ) : (
              "Create package"
            )}
          </Button>
        </CardContent>
      </Card>
    </form>
  );
}
