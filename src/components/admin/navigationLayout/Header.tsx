import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import RouterRefreshButton from "../booking/RouterRefresh";
import { AdminBreadcrumbs } from "./AdminBreadcrumbs";
import { ModeToggle } from "./theme-changer";

export default function Header() {
  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        {/* 40px on phones (a thumb target), the compact 28px from md. */}
        <SidebarTrigger className="-ml-2 h-10 w-10 md:-ml-1 md:h-7 md:w-7" />
        <Separator orientation="vertical" className="mr-1 h-4" />
        <AdminBreadcrumbs />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <RouterRefreshButton variant="ghost" className="size-10 md:size-9" />
        <ModeToggle />
      </div>
    </header>
  );
}
