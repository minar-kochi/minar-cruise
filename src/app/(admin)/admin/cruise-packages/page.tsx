import { db } from "@/db";
import {
  AdminPage,
  DataCell,
  DataRow,
  DataTable,
  EmptyState,
  MobileCard,
  StatusBadge,
  ToneBadge,
  type DataColumn,
} from "@/components/admin/ui";
import {
  CATEGORY_SHORT_LABELS,
  formatDuration,
} from "@/components/admin/cruise-package/packageLabels";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Package, Pencil, Plus } from "lucide-react";
import Link from "next/link";

const COLUMNS: DataColumn[] = [
  { key: "title", header: "Package" },
  { key: "category", header: "Category", hideBelow: "md", className: "w-32" },
  {
    key: "duration",
    header: "Duration",
    hideBelow: "md",
    align: "right",
    className: "w-28",
  },
  { key: "home", header: "Home page", hideBelow: "md", className: "w-44" },
  { key: "visibility", header: "Public site", className: "w-28" },
  { key: "actions", header: "Actions", srOnly: true, className: "w-12" },
];

/** The two home-page placements a package can have, as short tags. */
function HomePlacements({
  carousel,
  special,
}: {
  carousel: boolean;
  special: boolean;
}) {
  if (!carousel && !special) {
    return <span className="text-muted-foreground">Not featured</span>;
  }
  return (
    <span className="flex flex-wrap gap-1">
      {carousel ? <ToneBadge tone="neutral">Carousel</ToneBadge> : null}
      {special ? <ToneBadge tone="neutral">Special Cruises</ToneBadge> : null}
    </span>
  );
}

export default async function CruisePackage() {
  const data = await db.package.findMany({
    select: {
      id: true,
      slug: true,
      title: true,
      duration: true,
      packageCategory: true,
      isVisible: true,
      showInCarousel: true,
      showInSpecialSection: true,
    },
    orderBy: {
      packageCategory: "asc",
    },
  });

  // Formatted once, rendered twice: table rows and phone cards.
  const rows = data.map((item) => ({
    ...item,
    href: `/admin/cruise-packages/${item.id}`,
    duration: formatDuration(item.duration),
    category: CATEGORY_SHORT_LABELS[item.packageCategory],
    placement: [
      item.showInCarousel && "in carousel",
      item.showInSpecialSection && "in Special Cruises",
    ]
      .filter(Boolean)
      .join(" and "),
  }));

  const newPackage = (
    <Link
      className={buttonVariants({ variant: "default" })}
      href="/admin/cruise-packages/new"
    >
      <Plus className="mr-1.5 size-4" aria-hidden />
      New package
    </Link>
  );

  return (
    <AdminPage
      title="Packages"
      description="Add a package, edit its copy, prices, amenities and images, or hide it from the public site."
      width="full"
      actions={data.length > 0 ? newPackage : undefined}
    >
      <DataTable
        columns={COLUMNS}
        caption="Cruise packages"
        bounded={false}
        cards={rows.map((item) => (
          <MobileCard
            key={item.id}
            href={item.href}
            label={`Edit ${item.title}`}
            title={item.title}
            meta={[
              [item.category, item.duration].filter(Boolean).join(", "),
              item.placement ? `Home page: ${item.placement}` : "Not featured",
              `/package/${item.slug}`,
            ]}
            status={
              <StatusBadge status={item.isVisible ? "VISIBLE" : "HIDDEN"} />
            }
          />
        ))}
        isEmpty={data.length === 0}
        empty={
          <EmptyState
            icon={Package}
            title="No packages yet"
            description="Each package is a cruise customers can book, such as a sunset or dinner cruise. Create one, then add its images and amenities."
            action={newPackage}
          />
        }
      >
        {rows.map((item) => {
          const { href, duration, category, placement } = item;
          return (
            <DataRow key={item.id}>
              <DataCell className="min-w-[12rem]">
                <Link
                  href={href}
                  className="rounded-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {item.title}
                </Link>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  /package/{item.slug}
                </p>
                {/* Folded columns: what the hidden cells would say, on one muted line. */}
                <p className="mt-0.5 text-xs text-muted-foreground md:hidden">
                  {[category, duration, placement].filter(Boolean).join(", ")}
                </p>
              </DataCell>
              <DataCell hideBelow="md">
                <ToneBadge tone="neutral">{category}</ToneBadge>
              </DataCell>
              <DataCell hideBelow="md" numeric>
                {duration || (
                  <span className="text-muted-foreground">Not set</span>
                )}
              </DataCell>
              <DataCell hideBelow="md">
                <HomePlacements
                  carousel={item.showInCarousel}
                  special={item.showInSpecialSection}
                />
              </DataCell>
              <DataCell>
                <StatusBadge status={item.isVisible ? "VISIBLE" : "HIDDEN"} />
              </DataCell>
              <DataCell align="right" className="py-1">
                <Link
                  href={href}
                  title={`Edit ${item.title}`}
                  aria-label={`Edit ${item.title}`}
                  className={cn(
                    buttonVariants({ variant: "ghost", size: "icon" }),
                    "size-8",
                  )}
                >
                  <Pencil className="size-4" aria-hidden />
                </Link>
              </DataCell>
            </DataRow>
          );
        })}
      </DataTable>
    </AdminPage>
  );
}
