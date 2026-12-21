import Link from "next/link";
import {
  CalendarDays,
  ChevronRight,
  Clock,
  Link2,
  List,
  Package,
  Ticket,
  type LucideIcon,
} from "lucide-react";
import { AdminPage, AdminSection } from "@/components/admin/ui";
import { buttonVariants } from "@/components/ui/button";
import {
  TodaySailings,
  UpcomingDays,
} from "@/components/admin/dashboard/home/TodayOverview";
import { formatDayKey, istToday } from "@/lib/datetime";

const SHORTCUTS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/admin/booking", label: "Bookings", icon: List },
  { href: "/admin/booking/recent", label: "Recent bookings", icon: Clock },
  { href: "/admin/booking-links/new", label: "New payment link", icon: Link2 },
  { href: "/admin/ticket", label: "Tickets", icon: Ticket },
  { href: "/admin/cruise-packages", label: "Packages", icon: Package },
];

export default async function Admin() {
  const today = istToday();
  return (
    <AdminPage
      title="Today"
      description={`${formatDayKey(today, "dateFull")}, IST.`}
      width="full"
      actions={
        <Link href="/admin/schedule" className={buttonVariants({ className: "gap-1.5" })}>
          <CalendarDays className="size-4" aria-hidden />
          Open schedule
        </Link>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <TodaySailings />
        <div className="space-y-4">
          <UpcomingDays />
          <AdminSection title="Shortcuts" flush>
            <nav aria-label="Shortcuts">
              <ul className="divide-y border-t">
                {SHORTCUTS.map(({ href, label, icon: Icon }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm transition-colors duration-150 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring lg:min-h-10"
                    >
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="flex-1">{label}</span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </AdminSection>
        </div>
      </div>
    </AdminPage>
  );
}
