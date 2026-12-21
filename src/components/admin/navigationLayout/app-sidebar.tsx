"use client";

import * as React from "react";
import Link from "next/link";
import { LogOut } from "lucide-react";
import { signOut } from "next-auth/react";
import toast from "react-hot-toast";

import { NavMain } from "@/components/nav-main";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import OpenScheduleButton from "../dashboard/Schedule/OpenScheduleButton";
import { sideBarData } from "./navigation-details";

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { logo: Logo, name } = sideBarData.teams[0];

  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip={name}>
              <Link href="/admin">
                <span className="flex aspect-square size-8 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
                  <Logo className="size-4" aria-hidden />
                </span>
                <span className="grid flex-1 text-left leading-tight">
                  <span className="truncate text-sm font-semibold">{name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    Admin
                  </span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <NavMain groups={sideBarData.groups} />
      </SidebarContent>

      <SidebarFooter className="gap-1 border-t border-sidebar-border">
        {/* The schedule sheet's opener has no icon, so it has no rail form. */}
        <div className="group-data-[collapsible=icon]:hidden">
          <OpenScheduleButton />
        </div>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Log out"
              className="text-muted-foreground"
              onClick={() => {
                toast.success("Signed out.");
                signOut({ redirect: true, callbackUrl: "/" });
              }}
            >
              <LogOut aria-hidden />
              <span>Log out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
