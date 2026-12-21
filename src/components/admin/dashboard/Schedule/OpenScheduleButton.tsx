"use client";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { useAppDispatch } from "@/hooks/adminStore/reducer";
import { setIsModalToggle } from "@/lib/features/modal/modalSlice";
import { CalendarClock } from "lucide-react";
import React from "react";

/** Opens the quick schedule panel (a sheet) over whatever screen is open. */
export default function OpenScheduleButton({ title }: { title?: string }) {
  const dispatch = useAppDispatch();
  return (
    <SidebarMenuButton
      onClick={() => {
        dispatch(setIsModalToggle());
      }}
      className="font-medium"
    >
      <CalendarClock aria-hidden />
      <span>{title ?? "Quick schedule"}</span>
    </SidebarMenuButton>
  );
}
