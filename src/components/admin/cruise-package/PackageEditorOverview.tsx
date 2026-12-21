"use client";

// The editor's "where am I, what is left" layer: the checklist rail (desktop),
// the section chips (phones), the Publish action and the card preview. All of
// it is read from the two queries the sections already make, so none of it
// costs a request; nothing here writes except Publish, which goes through the
// Settings section's own save.

import { trpc } from "@/app/_trpc/client";
import { StatusBadge, SubmitButton } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { AlertCircle, CheckCircle2, Circle, Clock, ImageIcon, Users } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import {
  SECTION_ANCHORS,
  useLivePreview,
  usePackageEditorActions,
  usePackageEditorState,
} from "./PackageEditorContext";
import { formatRupees, sailingTimeRange } from "./packageLabels";

type Tone = "done" | "todo" | "info";

type ChecklistItem = {
  key: keyof typeof SECTION_ANCHORS;
  label: string;
  /** Short status, e.g. "3 shown", "Featured missing". */
  status: string;
  tone: Tone;
};

/**
 * What the admin still has to do, from data the page already has. Guidance
 * only: the server enforces none of this, and Publish is never blocked by it.
 */
export function usePackageReadiness(packageId: string) {
  const content = trpc.admin.packages.getPackageContent.useQuery({
    id: packageId,
  });
  const images = trpc.admin.packages.getPackageImage.useQuery({
    id: packageId,
  });
  const { sections } = usePackageEditorState();

  const data = content.data;
  const imageRows = images.data?.packageImage ?? [];
  const featured = imageRows.find((img) => img.ImageUse === "PROD_FEATURED");
  const hasThumbnail = imageRows.some(
    (img) => img.ImageUse === "PROD_THUMBNAIL",
  );
  const shownAmenities =
    data?.amenities.items.filter((item) => item.isVisible).length ?? 0;

  const missing: string[] = [];
  if (data && shownAmenities === 0) missing.push("at least one amenity");
  if (images.data !== undefined && !featured) missing.push("a Featured image");

  const items: ChecklistItem[] = data
    ? [
        {
          key: "details",
          label: "Details",
          status: sections.details.dirty ? "Unsaved" : "Title, price, times",
          tone: sections.details.dirty ? "info" : "done",
        },
        {
          key: "amenities",
          label: "Amenities",
          status: sections.amenities.dirty
            ? "Unsaved"
            : shownAmenities === 0
              ? "None yet"
              : `${shownAmenities} shown`,
          tone: sections.amenities.dirty
            ? "info"
            : shownAmenities === 0
              ? "todo"
              : "done",
        },
        {
          key: "images",
          label: "Images",
          status: images.isLoading
            ? "Checking"
            : !featured
              ? "Featured missing"
              : !hasThumbnail
                ? "No share thumbnail"
                : `${imageRows.length} added`,
          tone: images.isLoading ? "info" : !featured ? "todo" : "done",
        },
        {
          key: "settings",
          label: "Booking rules",
          status: sections.settings.dirty
            ? "Unsaved"
            : data.onlyScheduledSailings
              ? "Scheduled sailings only"
              : "Any date",
          tone: sections.settings.dirty ? "info" : "done",
        },
      ]
    : [];

  return {
    isLoading: content.isLoading,
    data,
    items,
    missing,
    ready: missing.length === 0,
    featuredUrl: featured?.image?.url ?? null,
    featuredAlt: featured?.image?.alt ?? "",
  };
}

function ToneIcon({ tone, className }: { tone: Tone; className?: string }) {
  if (tone === "done") {
    return (
      <CheckCircle2
        className={cn("size-4 shrink-0 text-success-text", className)}
        aria-hidden
      />
    );
  }
  if (tone === "todo") {
    return (
      <AlertCircle
        className={cn("size-4 shrink-0 text-warning-text", className)}
        aria-hidden
      />
    );
  }
  return (
    <Circle
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
      aria-hidden
    />
  );
}

/** Which section is in view, for highlighting the nav. IntersectionObserver, no scroll listener. */
function useActiveSection() {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const ids = Object.values(SECTION_ANCHORS);
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      // A band a little above the middle of the screen: the section being read.
      { rootMargin: "-30% 0px -55% 0px" },
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
    // The anchors are the page's own wrappers, present from the first render.
  }, []);
  return active;
}

function jumpTo(anchor: string) {
  const el = document.getElementById(anchor);
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  // Move focus for keyboard and screen-reader users without a second scroll.
  el.focus({ preventScroll: true });
}

/** Publish (or "Save and publish") while the package is hidden. */
export function PublishButton({
  packageId,
  className,
  size,
}: {
  packageId: string;
  className?: string;
  size?: "default" | "sm";
}) {
  const actions = usePackageEditorActions();
  const { unsaved, saving, publishing } = usePackageEditorState();
  const { data, ready } = usePackageReadiness(packageId);
  if (!data || data.isVisible) return null;
  return (
    <SubmitButton
      type="button"
      size={size}
      // Primary once the essentials exist; still allowed before, just quieter.
      variant={ready ? "default" : "outline"}
      pending={publishing}
      pendingLabel="Publishing"
      disabled={saving && !publishing}
      onClick={() => void actions?.saveAll({ publish: true })}
      className={className}
    >
      {unsaved.length > 0 ? "Save and publish" : "Publish"}
    </SubmitButton>
  );
}

/** Desktop rail: checklist with jump links, publish state, and the card preview. */
export function PackageChecklist({ packageId }: { packageId: string }) {
  const { isLoading, data, items, missing, ready } =
    usePackageReadiness(packageId);
  const active = useActiveSection();

  if (isLoading || !data) {
    return (
      <div className="space-y-2 rounded-lg border bg-card p-4" aria-busy="true">
        <Skeleton className="h-5 w-32" />
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }

  return (
    <nav
      aria-label="Package sections"
      className="rounded-lg border bg-card shadow-[0_1px_2px_hsl(240_10%_10%/0.04)]"
    >
      <div className="flex items-center justify-between gap-2 px-4 pb-1.5 pt-3">
        <h2 className="text-sm font-semibold">Package checklist</h2>
        <StatusBadge status={data.isVisible ? "VISIBLE" : "HIDDEN"} />
      </div>
      <ul className="px-1.5 pb-1.5">
        {items.map((item) => {
          const anchor = SECTION_ANCHORS[item.key];
          const current = active === anchor;
          return (
            <li key={item.key}>
              <a
                href={`#${anchor}`}
                aria-current={current ? "location" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  jumpTo(anchor);
                }}
                className={cn(
                  "flex min-h-10 items-center gap-2.5 rounded-md px-2.5 py-1 text-sm transition-colors duration-150",
                  "hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  current && "bg-muted",
                )}
              >
                <ToneIcon tone={item.tone} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium leading-5">
                    {item.label}
                  </span>
                  <span
                    className={cn(
                      "block truncate text-[0.8125rem] leading-5",
                      item.tone === "todo"
                        ? "text-warning-text"
                        : "text-muted-foreground",
                    )}
                  >
                    {item.status}
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      {!data.isVisible ? (
        <div className="space-y-2 border-t px-4 py-3">
          <p className="text-pretty text-[0.8125rem] leading-5 text-muted-foreground">
            {ready
              ? "Everything customers need is here. Publishing puts it on the home page, search and the menu."
              : `Hidden from the site. Before publishing, add ${missing.join(" and ")}.`}
          </p>
          <PublishButton packageId={packageId} className="w-full" />
        </div>
      ) : null}
    </nav>
  );
}

/** Phones and tablets: the same sections as a sticky row of chips. */
export function PackageSectionChips({ packageId }: { packageId: string }) {
  const { data, items } = usePackageReadiness(packageId);
  const active = useActiveSection();
  if (!data) return null;
  return (
    <nav
      aria-label="Package sections"
      // Bleeds to the layout gutter (12px, 16px from sm) so the chips scroll
      // edge to edge under the admin header.
      className="sticky top-12 z-10 -mx-3 mb-4 border-b bg-background px-3 py-2 sm:-mx-4 sm:px-4 lg:hidden"
    >
      <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none]">
        {items.map((item) => {
          const anchor = SECTION_ANCHORS[item.key];
          const current = active === anchor;
          return (
            <li key={item.key} className="shrink-0">
              <a
                href={`#${anchor}`}
                aria-current={current ? "location" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  jumpTo(anchor);
                }}
                className={cn(
                  "flex h-10 items-center gap-1.5 whitespace-nowrap rounded-md border bg-card px-3 text-sm transition-colors duration-150",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  current && "border-primary/50 bg-brand-subtle text-brand-subtle-foreground",
                )}
              >
                <ToneIcon tone={item.tone} className="size-3.5" />
                <span className="font-medium">{item.label}</span>
                {item.tone !== "done" ? (
                  <span
                    className={cn(
                      "text-[0.8125rem]",
                      item.tone === "todo"
                        ? "text-warning-text"
                        : "text-muted-foreground",
                    )}
                  >
                    {item.status}
                  </span>
                ) : null}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** "2 h 30 m" the way the public card prints it ("2h 30m"). */
function publicDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export type PackagePreviewValues = {
  title: string;
  adultPrice: number;
  startMinutesIst: number | null;
  duration: number | null;
};

/**
 * A close copy of the public package card (components/home/PackageCard): the
 * Featured photo, the title, the adult price and the duration, plus the sailing
 * time the package page prints. Presentation only; nothing here is clickable.
 */
export function PackagePreviewCard({
  values,
  imageUrl,
  imageAlt,
  className,
}: {
  values: PackagePreviewValues;
  imageUrl: string | null;
  imageAlt?: string;
  className?: string;
}) {
  const time = sailingTimeRange(values.startMinutesIst, values.duration);
  const title = values.title.trim();
  return (
    <figure className={cn("space-y-2", className)}>
      <div className="relative aspect-[5/4] overflow-hidden rounded-md bg-muted">
        {imageUrl ? (
          <>
            <Image
              src={imageUrl}
              alt={imageAlt ?? ""}
              fill
              sizes="(min-width: 1024px) 272px, 100vw"
              className="object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
          </>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-muted pb-20 text-muted-foreground">
            <ImageIcon className="size-6" aria-hidden />
            <span className="text-xs">No Featured image yet</span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0">
          <p
            className={cn(
              "mx-3 mb-2 line-clamp-2 text-lg font-semibold leading-tight",
              imageUrl ? "text-white" : "text-foreground",
            )}
          >
            {title || "Untitled package"}
          </p>
          <div className="flex items-center gap-2 bg-black/40 p-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-0.5 text-xs font-medium tabular-nums text-black">
              <Users className="size-3.5" aria-hidden />
              {formatRupees(values.adultPrice || 0)}
            </span>
            {values.duration ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-0.5 text-xs font-medium tabular-nums text-black">
                <Clock className="size-3.5" aria-hidden />
                {publicDuration(values.duration)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <figcaption className="text-[0.8125rem] leading-5 text-muted-foreground">
        {time ? (
          <>
            Sails <span className="tabular-nums text-foreground">{time}</span>{" "}
            IST.{" "}
          </>
        ) : null}
        Its card on the site, updated as you type.
      </figcaption>
    </figure>
  );
}

/** The preview wired to the editor: live details values, saved Featured image. */
export function LivePackagePreview({
  packageId,
  className,
}: {
  packageId: string;
  className?: string;
}) {
  const live = useLivePreview();
  const { data, featuredUrl, featuredAlt } = usePackageReadiness(packageId);
  if (!data) return null;
  const values: PackagePreviewValues = live ?? {
    title: data.title,
    adultPrice: data.adultPrice / 100,
    startMinutesIst: data.startMinutesIst,
    duration: data.duration,
  };
  return (
    <PackagePreviewCard
      values={values}
      imageUrl={featuredUrl}
      imageAlt={featuredAlt}
      className={className}
    />
  );
}
