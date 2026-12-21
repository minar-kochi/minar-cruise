import {
  CalendarDays,
  Images,
  LayoutDashboard,
  Link2,
  Newspaper,
  PhoneCall,
  Users,
  Receipt,
  Settings2,
  Sailboat,
  ShipIcon,
  Ticket,
  type LucideIcon,
} from "lucide-react";

export type NavLink = { title: string; url: string };

export type NavSection = {
  title: string;
  /**
   * The first path segment after /admin that belongs to this section
   * ("admin" for the dashboard at /admin itself). Drives the active state.
   */
  routeName: string;
  icon: LucideIcon;
  items: NavLink[];
};

export type NavGroup = { label: string; sections: NavSection[] };

export const sideBarData = {
  teams: [
    {
      name: "Minar Cruise",
      logo: ShipIcon,
    },
  ],
  groups: [
    {
      label: "Operations",
      sections: [
        {
          title: "Dashboard",
          routeName: "admin",
          icon: LayoutDashboard,
          items: [{ title: "Dashboard", url: "/admin" }],
        },
        {
          title: "Schedule",
          routeName: "schedule",
          icon: CalendarDays,
          items: [
            { title: "By day", url: "/admin/schedule" },
            { title: "All sailings", url: "/admin/schedule/view" },
          ],
        },
        {
          title: "Bookings",
          routeName: "booking",
          icon: Ticket,
          items: [
            { title: "Bookings by sailing", url: "/admin/booking" },
            { title: "Recent bookings", url: "/admin/booking/recent" },
          ],
        },
        {
          title: "Booking links",
          routeName: "booking-links",
          icon: Link2,
          items: [
            { title: "All links", url: "/admin/booking-links" },
            { title: "Generate link", url: "/admin/booking-links/new" },
          ],
        },
        {
          title: "Leads",
          routeName: "leads",
          icon: PhoneCall,
          items: [{ title: "Call list", url: "/admin/leads" }],
        },
        {
          title: "Customers",
          routeName: "customers",
          icon: Users,
          items: [{ title: "All people", url: "/admin/customers" }],
        },
      ],
    },
    {
      label: "Content",
      sections: [
        {
          title: "Packages",
          routeName: "cruise-packages",
          icon: Sailboat,
          items: [{ title: "Packages", url: "/admin/cruise-packages" }],
        },
        {
          title: "Blog",
          routeName: "blog",
          icon: Newspaper,
          items: [
            { title: "All posts", url: "/admin/blog/view" },
            { title: "New post", url: "/admin/blog/create" },
          ],
        },
        {
          title: "Image gallery",
          routeName: "image-uploader",
          icon: Images,
          items: [{ title: "Image gallery", url: "/admin/image-uploader" }],
        },
      ],
    },
    {
      label: "Configuration",
      sections: [
        {
          title: "Tax (GST)",
          routeName: "tax-configuration",
          icon: Receipt,
          items: [{ title: "Tax (GST)", url: "/admin/tax-configuration" }],
        },
        {
          title: "Settings",
          routeName: "settings",
          icon: Settings2,
          items: [
            { title: "Booking rules", url: "/admin/settings/booking" },
            { title: "Site & SEO", url: "/admin/settings/site" },
            { title: "Show / hide sections", url: "/admin/settings/visibility" },
          ],
        },
      ],
    },
  ] satisfies NavGroup[],
};

/** First path segment under /admin, or "admin" for the dashboard itself. */
export function sectionKeyOf(pathname: string): string {
  return pathname.split("/")[2] || "admin";
}

/**
 * The section and sub-link the current path belongs to. The sub-link is the
 * longest URL that prefixes the path, so /admin/booking/recent picks "Recent
 * bookings" rather than "Bookings by sailing".
 */
export function findActiveNav(pathname: string): {
  section?: NavSection;
  link?: NavLink;
} {
  const key = sectionKeyOf(pathname);
  const section = sideBarData.groups
    .flatMap((g) => g.sections)
    .find((s) => s.routeName === key);
  if (!section) return {};
  const link = section.items
    .filter((i) => pathname === i.url || pathname.startsWith(`${i.url}/`))
    .sort((a, b) => b.url.length - a.url.length)[0];
  return { section, link };
}
