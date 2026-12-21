"use client";
import { trpc } from "@/app/_trpc/client";
import { ConfirmDialog, DangerButton, ToneBadge } from "@/components/admin/ui";
import { TSingularTGetPackageAllImage } from "@/db/data/dto/package";
import { Trash2 } from "lucide-react";
import Image from "next/image";
import toast from "react-hot-toast";
import { IMAGE_USE_META } from "./packageLabels";

export default function PackageImageCard({
  dbImage,
}: {
  dbImage: TSingularTGetPackageAllImage;
}) {
  const { setData } = trpc.useUtils().admin.packages.getPackageImage;
  const { mutateAsync: removeImage } =
    trpc.admin.packages.removeImage.useMutation({
      onSuccess() {
        setData({ id: dbImage.packageId }, (isData) => {
          if (!isData?.packageImage?.length) {
            return null;
          }
          return {
            title: isData.title,
            packageImage: isData.packageImage.filter(
              (fv) => fv.id !== dbImage.id,
            ),
          };
        });
        toast.success("Image removed from the package.");
      },
      onError(error) {
        toast.error(`Couldn't remove the image. ${error.message}`);
      },
    });

  const use = IMAGE_USE_META[dbImage.ImageUse];
  const alt = dbImage.image?.alt?.trim();

  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-md border bg-card">
      <div className="relative aspect-[4/3] bg-muted">
        <Image
          alt={alt ?? ""}
          src={dbImage.image?.url ?? "/assets/world-map.png"}
          fill
          sizes="(min-width: 1024px) 240px, (min-width: 640px) 30vw, 50vw"
          className="object-cover"
        />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2">
        <ToneBadge tone={use.tone} className="self-start">
          {use.label}
        </ToneBadge>
        {alt ? (
          <p
            className="line-clamp-2 text-[0.8125rem] leading-5 text-muted-foreground"
            title={alt}
          >
            {alt}
          </p>
        ) : (
          <p className="text-[0.8125rem] leading-5 text-warning-text">
            No alt text
          </p>
        )}
        <ConfirmDialog
          title={`Remove this ${use.label.toLowerCase()} image from the package?`}
          description={
            dbImage.ImageUse === "COMMON"
              ? "It stops appearing on the package page. The file stays in the media library, so you can add it again."
              : `The package will have no ${use.label} image until you add another. The file stays in the media library.`
          }
          confirmLabel="Remove image"
          pendingLabel="Removing"
          onConfirm={() => removeImage({ id: dbImage.id })}
          trigger={
            <DangerButton size="sm" className="mt-auto w-full">
              <Trash2 className="mr-1.5 size-3.5" aria-hidden />
              Remove
            </DangerButton>
          }
        />
      </div>
    </li>
  );
}
