"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  findActiveNav,
  type NavGroup,
} from "@/components/admin/navigationLayout/navigation-details";
import { cn } from "@/lib/utils";

// The active row wears the brand tint; hover stays neutral (sidebar-accent).
// In the phone sheet rows grow to 40px so each is an easy thumb target.
const TOUCH = "max-md:h-10";
const ACTIVE =
  "data-[active=true]:bg-brand-subtle data-[active=true]:font-medium data-[active=true]:text-brand-subtle-foreground data-[active=true]:hover:bg-brand-subtle data-[active=true]:hover:text-brand-subtle-foreground";

/**
 * Admin-only sidebar menu. A section with one page is a plain link; a section
 * with several is a disclosure that starts open when the current page is in it.
 * In the collapsed icon rail the sub-links are hidden, so a multi-page section
 * becomes a link to its first page instead of a disclosure nobody can open.
 */
export function NavMain({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  const { state, isMobile, setOpenMobile } = useSidebar();
  const { section: activeSection, link: activeLink } = findActiveNav(pathname);
  const rail = state === "collapsed" && !isMobile;
  // Following a link inside the mobile sheet should also close the sheet.
  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <>
      {groups.map((group) => (
        <SidebarGroup key={group.label} className="py-1">
          <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
          <SidebarMenu>
            {group.sections.map((section) => {
              const Icon = section.icon;
              const isActiveSection =
                activeSection?.routeName === section.routeName;

              if (section.items.length === 1 || rail) {
                const href = section.items[0].url;
                return (
                  <SidebarMenuItem key={section.routeName}>
                    <SidebarMenuButton
                      asChild
                      tooltip={section.title}
                      isActive={isActiveSection}
                      className={cn(ACTIVE, TOUCH)}
                    >
                      <Link
                        href={href}
                        onClick={closeOnMobile}
                        aria-current={isActiveSection ? "page" : undefined}
                      >
                        <Icon aria-hidden />
                        <span>{section.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              }

              return (
                <Collapsible
                  key={section.routeName}
                  asChild
                  defaultOpen={isActiveSection}
                  className="group/collapsible"
                >
                  <SidebarMenuItem>
                    <CollapsibleTrigger asChild>
                      <SidebarMenuButton
                        tooltip={section.title}
                        className={cn(
                          TOUCH,
                          isActiveSection &&
                            "font-medium text-foreground [&>svg:first-child]:text-brand",
                        )}
                      >
                        <Icon aria-hidden />
                        <span>{section.title}</span>
                        <ChevronRight
                          aria-hidden
                          className="ml-auto transition-transform duration-150 group-data-[state=open]/collapsible:rotate-90"
                        />
                      </SidebarMenuButton>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <SidebarMenuSub>
                        {section.items.map((item) => {
                          const isActive = activeLink?.url === item.url;
                          return (
                            <SidebarMenuSubItem key={item.url}>
                              <SidebarMenuSubButton
                                asChild
                                isActive={isActive}
                                className={cn(ACTIVE, TOUCH)}
                              >
                                <Link
                                  href={item.url}
                                  onClick={closeOnMobile}
                                  aria-current={isActive ? "page" : undefined}
                                >
                                  <span>{item.title}</span>
                                </Link>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          );
                        })}
                      </SidebarMenuSub>
                    </CollapsibleContent>
                  </SidebarMenuItem>
                </Collapsible>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </>
  );
}
