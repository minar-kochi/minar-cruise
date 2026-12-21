"use client";

import { trpc } from "@/app/_trpc/client";
import { AdminSection, EmptyState, Notice } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { ImageIcon } from "lucide-react";
import PackageChooseImage from "./PackageChooseImage";
import PackageImageCard from "./packageImageCard";
import { PackageTabError } from "./PackageFormParts";

const GRID = "grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4";
const USE_ORDER = { PROD_FEATURED: 0, PROD_THUMBNAIL: 1, COMMON: 2 } as const;

/** The Images tab: what the package uses, what is missing, and "Add image". */
export default function PackageImagesPanel({
  packageId,
}: {
  packageId: string;
}) {
  const { data, isLoading, error, refetch, isRefetching } =
    trpc.admin.packages.getPackageImage.useQuery({ id: packageId });

  // The DTO swallows its own errors and returns null, so "no data after
  // loading" is the failure case here, not only a thrown error.
  if (!isLoading && (error || !data)) {
    return (
      <PackageTabError
        title="Couldn't load this package's images"
        message={error?.message}
        onRetry={() => refetch()}
        retrying={isRefetching}
      />
    );
  }

  // Featured first, then Thumbnail, then the rest: the order they matter in.
  const images = [...(data?.packageImage ?? [])].sort(
    (a, b) => USE_ORDER[a.ImageUse] - USE_ORDER[b.ImageUse],
  );
  const missing = (["PROD_FEATURED", "PROD_THUMBNAIL"] as const).filter(
    (use) => !images.some((img) => img.ImageUse === use),
  );

  return (
    <AdminSection
      title="Images"
      description="From the media library. Adding or removing one saves straight away; removing only takes it off this package."
      // ONE picker, always here. It used to live in the empty state until the
      // first image existed and then move up to this slot — so the first save
      // unmounted the open dialog mid-flow instead of letting the admin add the
      // next image, which is what the picker resets itself to allow.
      actions={
        <PackageChooseImage
          packageId={packageId}
          triggerVariant={missing.includes("PROD_FEATURED") ? "default" : undefined}
          suggestedUse={missing[0] ?? "COMMON"}
        />
      }
    >
      {isLoading ? (
        <ul className={GRID} aria-busy="true" aria-label="Loading images">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="overflow-hidden rounded-md border">
              <Skeleton className="aspect-[4/3] w-full rounded-none" />
              <div className="space-y-2 p-2.5">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-3.5 w-3/4" />
                <Skeleton className="h-8 w-full" />
              </div>
            </li>
          ))}
        </ul>
      ) : images.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title="No images yet"
          description="Start with the Featured image, the photo on this package's cards. Add image picks Featured for you."
        />
      ) : (
        <div className="space-y-3">
          {missing.length > 0 ? (
            <Notice tone="warning">
              {missing
                .map((use) =>
                  use === "PROD_FEATURED"
                    ? "Add a Featured image: it is the photo on this package's cards."
                    : "Add a Thumbnail image: it is the preview when the package page is shared.",
                )
                .join(" ")}
            </Notice>
          ) : null}
          <ul className={GRID} aria-label="Package images">
            {images.map((dbImage) => (
              <PackageImageCard
                key={`${dbImage.imageId}-${dbImage.packageId}-PackageImageCard`}
                dbImage={dbImage}
              />
            ))}
          </ul>
        </div>
      )}
    </AdminSection>
  );
}
