"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { AdminDialog, type AdminDialogProps } from "@/components/admin/ui";

/**
 * Frame for intercepted routes: opens on mount, and closing it goes back to
 * the page underneath. Also used by the blog preview modal.
 *
 * Built on AdminDialog, so it is a centred dialog from `md` and a bottom sheet
 * on phones, with the same title / description header either way.
 */
export function Modal({
  children,
  title,
  description,
  footer,
  size = "md",
  className,
  bodyClassName,
}: {
  children: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  size?: AdminDialogProps["size"];
  className?: string;
  bodyClassName?: string;
}) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (!isOpen) {
      setIsOpen(true);
    }
  }, [isOpen]);

  function onDismiss() {
    router.back();
  }

  return createPortal(
    <AdminDialog
      open={isOpen}
      onOpenChange={(value) => {
        if (!value) {
          onDismiss();
        }
        setIsOpen(value);
      }}
      title={title}
      description={description}
      footer={footer}
      size={size}
      className={className}
      bodyClassName={bodyClassName}
    >
      {children}
    </AdminDialog>,
    document.getElementById("modal-root")!,
  );
}
