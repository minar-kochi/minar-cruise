"use client";
import { trpc } from "@/app/_trpc/client";
import { EmptyState, ErrorState } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ImageOff, Link2, Loader2, Tags } from "lucide-react";
import Image from "next/image";
import React from "react";
import toast from "react-hot-toast";
import { useInView } from "react-intersection-observer";

interface ChooseImgProps {
  onSelectImage?: (imageId: string, url: string) => void;
  showLink?: boolean;
}

const VIEW_BEFORE_PX = 150;

/**
 * The image gallery grid. Used to pick an image (blog cover, package images)
 * and, with `showLink`, on the gallery page to copy an image's URL or alt text.
 * The `group-[.cruise-package]` / `group-[.image-upload]` classes let the
 * parent pick the grid shape.
 */
export default function ChooseImg({
  onSelectImage,
  showLink = false,
}: ChooseImgProps) {
  const { ref, inView } = useInView({
    threshold: 0,
    rootMargin: `${VIEW_BEFORE_PX}px 0px`,
    onChange(inView, entry) {
      if (entry.isIntersecting) {
        fetchNextPage();
      }
    },
  });

  const {
    data,
    fetchNextPage,
    isFetching,
    isFetchingNextPage,
    isLoading,
    hasNextPage,
    error,
    refetch,
    isRefetching,
  } = trpc.admin.blog.getImagesInfinity.useInfiniteQuery(
    {
      limit: 6,
    },
    {
      getNextPageParam: (lastPage) => lastPage?.nextCursor,
    },
  );

  const handleImageClick = (id: string, url: string) => {
    onSelectImage && onSelectImage(id, url);
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const items = data?.pages.flatMap((page) => page?.response ?? []) ?? [];

  if (error && !data) {
    return (
      <ErrorState
        title="Couldn't load the gallery"
        description={error.message}
        onRetry={() => refetch()}
        retrying={isRefetching}
      />
    );
  }

  if (!isLoading && items.length === 0) {
    return (
      <EmptyState
        icon={ImageOff}
        title="No images yet"
        description="Upload an image to the gallery, then it can be picked here."
      />
    );
  }

  return (
    <div>
      {/* Four across in a dialog; up to six on the full-width gallery page. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:group-[.image-upload]:grid-cols-5 2xl:group-[.image-upload]:grid-cols-6">
        {isLoading
          ? Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="aspect-[4/3] w-full rounded-md" />
            ))
          : items.map((item, i) => (
              <div
                key={`${item.id}-choose-image-${i}`}
                className="group/tile relative aspect-[4/3] w-full overflow-hidden rounded-md border bg-muted group-[.cruise-package]:aspect-square"
              >
                <button
                  type="button"
                  onClick={() => handleImageClick(item?.id, item?.url)}
                  aria-label={
                    onSelectImage ? `Choose image: ${item?.alt}` : item?.alt
                  }
                  className={cn(
                    "block size-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    onSelectImage ? "cursor-pointer" : "cursor-default",
                  )}
                >
                  <Image
                    className="size-full object-cover transition-opacity duration-150 group-hover/tile:opacity-90"
                    src={item?.url ?? "/assets/world-map.png"}
                    alt={item?.alt}
                    width={720}
                    height={480}
                  />
                </button>
                {showLink ? (
                  <div className="absolute right-1.5 top-1.5 flex gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      className="size-8 bg-card/95 shadow-sm"
                      title="Copy image URL"
                      aria-label={`Copy URL of ${item.alt}`}
                      onClick={() => {
                        handleCopy(item.url);
                        toast.success("Image URL copied.");
                      }}
                    >
                      <Link2 className="size-4" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      className="size-8 bg-card/95 shadow-sm"
                      title="Copy alt text"
                      aria-label={`Copy alt text of ${item.alt}`}
                      onClick={() => {
                        handleCopy(item.alt);
                        toast.success("Alt text copied.");
                      }}
                    >
                      <Tags className="size-4" aria-hidden />
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
      </div>
      <div className="mt-3 flex flex-col items-center justify-center">
        <div ref={ref} className="h-px w-full" aria-hidden />
        {hasNextPage || isFetchingNextPage ? (
          <Button
            type="button"
            onClick={() => {
              fetchNextPage();
            }}
            variant="outline"
            size="sm"
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? (
              <>
                <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />
                Loading more
              </>
            ) : (
              "Load more"
            )}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
