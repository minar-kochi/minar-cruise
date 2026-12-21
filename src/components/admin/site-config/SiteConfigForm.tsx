"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  ErrorState,
  FormField,
  SaveBar,
  SectionSkeleton,
} from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  SiteConfigValidator,
  TSiteConfigValidator,
} from "@/lib/validators/SiteConfigValidator";
import { zodResolver } from "@hookform/resolvers/zod";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { FieldError, FieldErrors, useForm } from "react-hook-form";
import toast from "react-hot-toast";

/**
 * Comma/enter-separated list editor for the string[] columns (keywords, booking
 * numbers). RHF cannot register an array of bare strings usefully, so these are
 * held in local state and pushed into the form with `setValue`.
 */
function TagListEditor({
  id,
  label,
  hint,
  placeholder,
  values,
  onChange,
  error,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  placeholder: string;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");

  function commit() {
    const parts = draft
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) return;
    onChange([...values, ...parts]);
    setDraft("");
  }

  return (
    <div>
      <FormField
        id={id}
        label={label}
        help={hint}
        error={error}
        suffix={
          <Button type="button" variant="outline" onClick={commit}>
            Add
          </Button>
        }
      >
        <Input
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              // This lives inside a <form>; Enter would otherwise submit it.
              e.preventDefault();
              commit();
            }
          }}
        />
      </FormField>
      {values.length ? (
        <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label={label}>
          {values.map((value, index) => (
            <li
              key={`${value}-${index}`}
              className="inline-flex h-9 items-center gap-1 rounded-md border bg-muted pl-2.5 pr-1 text-sm sm:h-7"
            >
              {value}
              <button
                type="button"
                aria-label={`Remove ${value}`}
                onClick={() => onChange(values.filter((_, i) => i !== index))}
                className="grid size-7 place-items-center rounded-sm sm:size-5 text-muted-foreground transition-colors duration-150 hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[0.8125rem] text-muted-foreground">None yet.</p>
      )}
    </div>
  );
}

/** An array field's error: its own message, or its first item's. */
function listError(
  e: { message?: string } | ({ message?: string } | undefined)[] | undefined,
): string | undefined {
  if (!e) return undefined;
  if (Array.isArray(e)) return e.find((item) => item?.message)?.message;
  return e.message;
}

export default function SiteConfigForm() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch, isRefetching } =
    trpc.admin.siteConfig.getSiteConfig.useQuery();

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = useForm<TSiteConfigValidator>({
    resolver: zodResolver(SiteConfigValidator),
    defaultValues: {
      siteName: "",
      metaTitle: "",
      metaDescription: "",
      keywords: [],
      ogImage: "/thumbnail.jpg",
      bookingNumbers: [],
      contactEmail: null,
    },
  });

  useEffect(() => {
    if (!data) return;
    reset({
      siteName: data.siteName,
      metaTitle: data.metaTitle,
      metaDescription: data.metaDescription,
      keywords: data.keywords,
      ogImage: data.ogImage,
      bookingNumbers: data.bookingNumbers,
      contactEmail: data.contactEmail,
    });
  }, [data, reset]);

  const {
    mutate: updateSiteConfig,
    isPending,
    error: saveError,
  } = trpc.admin.siteConfig.updateSiteConfig.useMutation({
    onError(error) {
      toast.error(error.message, { duration: 6000 });
    },
    async onSuccess() {
      toast.success("Site settings saved. Pages refreshed.");
      await utils.admin.siteConfig.getSiteConfig.invalidate();
    },
  });

  if (isLoading) {
    return <SectionSkeleton sections={2} rows={4} />;
  }

  // Never show the form over empty defaults: saving them would wipe the site's
  // real name, title and numbers.
  if (error && !data) {
    return (
      <div className="rounded-lg border bg-card">
        <ErrorState
          title="Couldn't load the site settings"
          description={error.message}
          onRetry={() => refetch()}
          retrying={isRefetching}
        />
      </div>
    );
  }

  const keywords = watch("keywords");
  const bookingNumbers = watch("bookingNumbers");

  return (
    <form
      className="space-y-4"
      onSubmit={handleSubmit(
        (values) => updateSiteConfig(values),
        (formErrors: FieldErrors<TSiteConfigValidator>) => {
          const first = Object.values(formErrors).find(
            (e): e is FieldError => typeof e?.message === "string",
          )?.message;
          toast.error(first ?? "Check the highlighted fields.", {
            duration: 5000,
          });
        },
      )}
    >
      {/* Branding beside the (short) contact details from lg, so a wide
          screen is not one long column with nothing next to it. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <AdminSection
        title="Branding & SEO"
        description="Defaults for the browser tab, search results and share cards. A page can override them."
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
          <FormField
            id="siteName"
            label="Site name"
            error={errors.siteName?.message}
          >
            <Input {...register("siteName")} />
          </FormField>

          <FormField
            id="ogImage"
            label="Social share image"
            help={
              <>
                A path in /public (e.g. <code>/thumbnail.jpg</code>) or a full
                URL.
              </>
            }
            error={errors.ogImage?.message}
          >
            <Input {...register("ogImage")} />
          </FormField>
          </div>

          <FormField
            id="metaTitle"
            label="Default page title"
            help="Shown in the browser tab and as the headline in search results."
            error={errors.metaTitle?.message}
          >
            <Input {...register("metaTitle")} />
          </FormField>

          <FormField
            id="metaDescription"
            label="Default description"
            help="The snippet under the title in search results."
            error={errors.metaDescription?.message}
          >
            <Textarea rows={3} {...register("metaDescription")} />
          </FormField>

          <TagListEditor
            id="keywords"
            label="SEO keywords"
            placeholder="sunset cruise, Kochi tourism"
            hint="Press Enter or Add. Commas split several at once."
            values={keywords}
            error={listError(errors.keywords)}
            onChange={(next) =>
              setValue("keywords", next, { shouldDirty: true })
            }
          />
        </div>
      </AdminSection>

      <AdminSection
        title="Contact details"
        description="On the contact page and wherever customers are asked to call."
      >
        <div className="space-y-4">
          <TagListEditor
            id="bookingNumbers"
            label="Booking phone numbers"
            placeholder="+91 80890 21666"
            values={bookingNumbers}
            error={listError(errors.bookingNumbers)}
            onChange={(next) =>
              setValue("bookingNumbers", next, { shouldDirty: true })
            }
          />

          <FormField
            id="contactEmail"
            label="Contact email"
            optional
            error={errors.contactEmail?.message}
          >
            <Input
              inputMode="email"
              {...register("contactEmail", {
                setValueAs: (v) => (v === "" ? null : v),
              })}
            />
          </FormField>
        </div>
      </AdminSection>
      </div>

      <SaveBar
        pending={isPending}
        dirty={isDirty}
        error={saveError?.message}
        label="Save site settings"
      />
    </form>
  );
}
