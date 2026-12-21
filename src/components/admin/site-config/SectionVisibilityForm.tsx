"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  EmptyState,
  ErrorState,
  SaveBar,
  SectionSkeleton,
  ToggleList,
  ToggleRow,
} from "@/components/admin/ui";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";

type Section = { key: string; label: string; isVisible: boolean };

export default function SectionVisibilityForm() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch, isRefetching } =
    trpc.admin.siteConfig.getSectionVisibility.useQuery();

  const [sections, setSections] = useState<Section[]>([]);

  useEffect(() => {
    if (data) setSections(data);
  }, [data]);

  const {
    mutate: save,
    isPending,
    error: saveError,
  } = trpc.admin.siteConfig.updateSectionVisibility.useMutation({
    onError(error) {
      toast.error(error.message, { duration: 6000 });
    },
    async onSuccess() {
      toast.success("Visibility saved. Pages refreshed.");
      await utils.admin.siteConfig.getSectionVisibility.invalidate();
    },
  });

  if (isLoading) {
    return <SectionSkeleton sections={2} rows={4} />;
  }

  if (error && !data) {
    return (
      <div className="rounded-lg border bg-card">
        <ErrorState
          title="Couldn't load section visibility"
          description={error.message}
          onRetry={() => refetch()}
          retrying={isRefetching}
        />
      </div>
    );
  }

  const navSections = sections.filter((s) => s.key.startsWith("nav."));
  const pageSections = sections.filter((s) => s.key.startsWith("page."));
  const dirty = sections.some(
    (s) => data?.find((d) => d.key === s.key)?.isVisible !== s.isVisible,
  );

  function toggle(key: string, isVisible: boolean) {
    setSections((current) =>
      current.map((s) => (s.key === key ? { ...s, isVisible } : s)),
    );
  }

  function renderGroup(group: Section[], what: string) {
    if (!group.length) {
      return (
        <EmptyState
          className="py-6"
          title={`No ${what} to show or hide`}
        />
      );
    }
    return (
      <ToggleList>
        {group.map((section) => (
          <ToggleRow
            key={section.key}
            id={section.key}
            label={section.label.replace(/^(Navigation|Page) — /, "")}
            checked={section.isVisible}
            onCheckedChange={(checked) => toggle(section.key, checked)}
          />
        ))}
      </ToggleList>
    );
  }

  return (
    <div className="space-y-4">
      {/* Side by side from lg: two short lists of one-line toggles. */}
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <AdminSection
          title="Navigation links"
          description="Unticking removes the link from the header and mobile menu. The page stays reachable unless you hide it too."
        >
          {renderGroup(navSections, "navigation links")}
        </AdminSection>

        <AdminSection
          title="Pages"
          description="Unticking makes the page return 404, even from an old link."
        >
          {renderGroup(pageSections, "pages")}
        </AdminSection>
      </div>

      <SaveBar
        pending={isPending}
        dirty={dirty}
        error={saveError?.message}
        label="Save visibility"
        onSave={() =>
          save({
            sections: sections.map(({ key, isVisible }) => ({
              key,
              isVisible,
            })),
          })
        }
      />
    </div>
  );
}
