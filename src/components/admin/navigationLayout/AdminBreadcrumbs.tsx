"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { findActiveNav } from "./navigation-details";

/**
 * Section > page, derived from the sidebar map, so it never disagrees with the
 * nav. Detail routes below a page (e.g. one sailing's bookings) keep the page
 * as a link back up. On phones only the last crumb shows.
 */
export function AdminBreadcrumbs() {
  const pathname = usePathname();
  const { section, link } = findActiveNav(pathname);
  if (!section) return null;

  const crumbs: { label: string; href?: string }[] = [];
  const single = section.items.length === 1;
  if (!single || !link) {
    crumbs.push({ label: section.title, href: section.items[0].url });
  }
  if (link) {
    crumbs.push({ label: link.title, href: link.url });
  }
  if (pathname !== link?.url) {
    crumbs.push({ label: detailLabel(pathname) });
  }
  // The last crumb is the current page, never a link.
  const last = crumbs.length - 1;

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        {crumbs.map((crumb, i) => (
          <Fragment key={`${crumb.label}-${i}`}>
            {i > 0 ? <BreadcrumbSeparator className="hidden md:block" /> : null}
            <BreadcrumbItem
              className={i === last ? "min-w-0" : "hidden md:inline-flex"}
            >
              {i === last || !crumb.href ? (
                <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link href={crumb.href}>{crumb.label}</Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** A readable name for a route that is not itself in the sidebar. */
function detailLabel(pathname: string): string {
  const parts = pathname.split("/");
  const known: Record<string, string> = {
    view: "Details",
    add: "Add booking",
    update: "Edit",
    change: "Move booking",
    create: "New",
    new: "New",
    details: "Details",
  };
  for (let i = parts.length - 1; i > 1; i--) {
    if (known[parts[i]]) return known[parts[i]];
  }
  return "Details";
}
