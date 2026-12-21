"use client";

import {
  ActionBar,
  AdminDialog,
  ChoiceGroup,
  FormError,
  SubmitButton,
} from "@/components/admin/ui";
import { Button, type ButtonProps } from "@/components/ui/button";
import { useState } from "react";
import ChooseImg from "../blog/ChooseImg";
import { $Enums } from "@prisma/client";
import { trpc } from "@/app/_trpc/client";
import toast from "react-hot-toast";
import { ImagePlus } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { IMAGE_USE_META, type ImageUse } from "./packageLabels";

type SelectPackageImage = {
  id: string;
  imageUse: $Enums.IMAGE_USE;
};
const defaultState: SelectPackageImage = { id: "", imageUse: "COMMON" };

const USE_OPTIONS = (Object.keys(IMAGE_USE_META) as ImageUse[]).map(
  (value) => ({
    value,
    label: IMAGE_USE_META[value].label,
    description: IMAGE_USE_META[value].description,
  }),
);

/**
 * "Add image" for a package, in two steps inside one dialog: pick a file from
 * the media library, then say what it is for. After adding, the dialog goes
 * back to step one so several images can be added in a row.
 */
export default function PackageChooseImage({
  packageId,
  triggerVariant = "outline",
  suggestedUse = "COMMON",
}: {
  packageId: string;
  triggerVariant?: ButtonProps["variant"];
  /**
   * Pre-selected in step two: the role the package is still missing
   * (Featured first), so finishing a new package is pick, then Add.
   */
  suggestedUse?: ImageUse;
}) {
  const [selectImage, setSelectedImage] =
    useState<SelectPackageImage>(defaultState);
  // Only for the preview in step two; never sent.
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showNext, setNext] = useState(false);
  const { invalidate } = trpc.useUtils().admin.packages.getPackageImage;
  const {
    mutate: MutatePackageImage,
    isPending,
    error: addError,
    reset: resetMutation,
  } = trpc.admin.packages.setPackageImage.useMutation({
    async onSuccess() {
      toast.success("Image added to the package.");
      await invalidate({ id: packageId });
      setNext(false);
      setSelectedImage(defaultState);
    },
    async onError(error) {
      toast.error(error.message);
    },
  });

  const handleMutate = () => {
    if (!selectImage.id) {
      toast.error("Choose an image first.");
      return;
    }
    if (!selectImage.imageUse) {
      toast.error("Choose what the image is for.");
      return;
    }
    MutatePackageImage({
      data: {
        packageId,
        imageId: selectImage.id,
        ImageUse: selectImage.imageUse,
      },
    });
  };

  function goBack() {
    resetMutation();
    setNext(false);
  }

  return (
    // AdminDialog: a centred dialog from md, a bottom sheet on phones.
    <AdminDialog
      size="lg"
      onOpenChange={(open) => {
        // Every opening starts at step one with nothing picked.
        if (!open && !isPending) {
          setNext(false);
          setSelectedImage(defaultState);
          setPreviewUrl(null);
          resetMutation();
        }
      }}
      trigger={
        <Button type="button" variant={triggerVariant} size="sm">
          <ImagePlus className="mr-1.5 size-4" aria-hidden />
          Add image
        </Button>
      }
      title={showNext ? "What is this image for?" : "Add an image"}
      description={
        showNext ? (
          "Keep one Featured and one Thumbnail image per package. Everything else is Common."
        ) : (
          <>
            Pick one from the media library. To use a new photo, upload it in
            the{" "}
            <Link
              href="/admin/image-uploader"
              className="font-medium text-brand underline-offset-4 hover:underline"
            >
              Image gallery
            </Link>{" "}
            first.
          </>
        )
      }
      // The two steps own their scrolling, so Back returns to the same place.
      bodyClassName="flex flex-col overflow-hidden px-0 pb-0 md:px-0"
      footer={
        showNext ? (
          <ActionBar
            secondary={
              <Button
                type="button"
                variant="ghost"
                onClick={goBack}
                disabled={isPending}
              >
                Back
              </Button>
            }
            primary={
              <SubmitButton
                type="button"
                pending={isPending}
                pendingLabel="Adding"
                onClick={() => handleMutate()}
              >
                Add image
              </SubmitButton>
            }
          />
        ) : undefined
      }
    >
      {/* Both steps stay mounted so Back returns to the same scroll position. */}
      <div
        className={cn(
          "min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4 md:px-5",
          !showNext && "hidden",
        )}
      >
        {previewUrl ? (
          <div className="relative aspect-[4/3] w-40 overflow-hidden rounded-md border bg-muted">
            <Image
              src={previewUrl}
              alt="The image you picked"
              fill
              sizes="160px"
              className="object-cover"
            />
          </div>
        ) : null}
        <ChoiceGroup<ImageUse>
          name="packageImageUse"
          legend="Use"
          value={selectImage.imageUse}
          onChange={(value) =>
            setSelectedImage((prev) => ({ ...prev, imageUse: value }))
          }
          options={USE_OPTIONS}
        />
        <FormError>{addError?.message}</FormError>
      </div>
      <div
        className={cn(
          "group cruise-package min-h-0 flex-1 overflow-y-auto px-4 pb-4 md:px-5",
          showNext && "hidden",
        )}
      >
        <ChooseImg
          onSelectImage={(id, url) => {
            setSelectedImage({
              id,
              imageUse: suggestedUse,
            });
            setPreviewUrl(url);
            setNext(true);
          }}
        />
      </div>
    </AdminDialog>
  );
}
