"use client";
import React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import ScheduleBar from "./ScheduleContainer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { buttonVariants } from "@/components/ui/button";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { setIsModalOpen } from "@/lib/features/modal/modalSlice";

/**
 * The quick schedule panel, opened from the sidebar on any admin screen, and
 * from "Add departure" on All sailings (`useQuickAddDeparture`).
 */
export default function ScheduleBarWrapper() {
  const dispatch = useAppDispatch();
  const isModalOpen = useAppSelector((state) => state.modalStore);
  const close = () => dispatch(setIsModalOpen({ open: false }));
  return (
    <Sheet
      key={"Sheet-modal-schedule-modal"}
      open={isModalOpen.isModalOpen}
      onOpenChange={(value) => dispatch(setIsModalOpen({ open: value }))}
    >
      <SheetContent
        side={"rightWithLargerWidth"}
        // Full width on phones; the bottom padding clears the iOS home
        // indicator so the composer's action is never under it.
        className="w-full max-w-full overflow-y-auto overscroll-contain bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:max-w-lg"
      >
        <SheetHeader className="mb-3 space-y-0.5 pr-8 text-left">
          <SheetTitle className="text-lg font-semibold">Schedule</SheetTitle>
          <SheetDescription>
            Add, change or close a day&apos;s sailings.{" "}
            <Link
              href="/admin/schedule"
              onClick={close}
              className={buttonVariants({
                variant: "link",
                className: "h-auto gap-0.5 p-0 text-brand",
              })}
            >
              Open full screen
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </SheetDescription>
        </SheetHeader>
        <ScheduleBar variant="sheet" />
      </SheetContent>
    </Sheet>
  );
}
