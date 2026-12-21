"use client";
import { trpc } from "@/app/_trpc/client";
import {
  AdminPage,
  AdminSection,
  SaveBar,
  StatusBadge,
} from "@/components/admin/ui";
import PackageAmenitiesEditor from "@/components/admin/cruise-package/PackageAmenitiesEditor";
import PackageDetailsForm from "@/components/admin/cruise-package/PackageDetailsForm";
import {
  PackageEditorProvider,
  SECTION_ANCHORS,
  SECTION_LABELS,
  usePackageEditorActions,
  usePackageEditorState,
} from "@/components/admin/cruise-package/PackageEditorContext";
import {
  LivePackagePreview,
  PackageChecklist,
  PackageSectionChips,
  PublishButton,
} from "@/components/admin/cruise-package/PackageEditorOverview";
import PackageImagesPanel from "@/components/admin/cruise-package/PackageImagesPanel";
import PackageSettingsForm from "@/components/admin/cruise-package/PackageSettingsForm";
import { CATEGORY_LABELS } from "@/components/admin/cruise-package/packageLabels";
import { buttonVariants } from "@/components/ui/button";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

/**
 * The package editor: every part of a package on one page, one Save.
 *
 * It used to be four tabs with four saves, and a save on one tab refetched
 * the shared query and re-seeded the others, silently throwing away their
 * unsaved edits. Now each section still saves through its own procedure, but
 * the page saves whichever are unsaved together, keeps edits across each
 * other's refetches, and asks before navigating away from unsaved work.
 */
export default function PackageEditPage({
  params: { id },
}: {
  params: { id: string };
}) {
  return (
    <PackageEditorProvider>
      <PackageEditor id={id} />
    </PackageEditorProvider>
  );
}

/** A scroll target for the section nav; focusable so the jump moves focus too. */
function Anchor({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div
      id={id}
      tabIndex={-1}
      // Clear the 48px admin header (and the phone chips row under it).
      className="scroll-mt-28 outline-none lg:scroll-mt-16"
    >
      {children}
    </div>
  );
}

function PackageEditor({ id }: { id: string }) {
  // The same query every section reads, so this adds no request. Its title
  // and visibility follow each save because the sections invalidate it.
  const { data, error } = trpc.admin.packages.getPackageContent.useQuery({
    id,
  });

  const title = data ? (
    data.title
  ) : error ? (
    "Edit package"
  ) : (
    <span className="inline-block h-7 w-56 max-w-full animate-pulse rounded-md bg-muted align-middle">
      <span className="sr-only">Loading package</span>
    </span>
  );

  return (
    <AdminPage
      title={title}
      description={
        data ? (
          <>
            {CATEGORY_LABELS[data.packageCategory]} package at{" "}
            <code className="break-all rounded bg-muted px-1 py-0.5 text-[0.8125rem] text-foreground">
              /package/{data.slug}
            </code>
            . Saving updates the public site straight away.
          </>
        ) : (
          "Saving updates the public site straight away."
        )
      }
      badge={
        data ? (
          <StatusBadge status={data.isVisible ? "VISIBLE" : "HIDDEN"} />
        ) : null
      }
      back={{ href: "/admin/cruise-packages", label: "All packages" }}
      // Form column plus the checklist rail from lg (docs/admin-ui.md 4a).
      width="default"
      actions={
        data?.isVisible ? (
          <a
            href={`/package/${data.slug}`}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline" })}
          >
            <ExternalLink className="mr-1.5 size-4" aria-hidden />
            View on site
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : data ? (
          <PublishButton packageId={id} />
        ) : null
      }
    >
      <PackageSectionChips packageId={id} />

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start lg:gap-4">
        <div className="min-w-0 space-y-4">
          <Anchor id={SECTION_ANCHORS.details}>
            <PackageDetailsForm packageId={id} />
          </Anchor>

          {/* The rail holds the preview from lg; below that it sits here,
              right after the fields it reflects. */}
          <AdminSection title="Card preview" className="lg:hidden">
            <LivePackagePreview packageId={id} className="max-w-xs" />
          </AdminSection>

          <Anchor id={SECTION_ANCHORS.amenities}>
            <PackageAmenitiesEditor packageId={id} />
          </Anchor>

          <Anchor id={SECTION_ANCHORS.images}>
            <PackageImagesPanel packageId={id} />
          </Anchor>

          <Anchor id={SECTION_ANCHORS.settings}>
            <PackageSettingsForm packageId={id} />
          </Anchor>

          <EditorSaveBar />
        </div>

        {/* Scrolls on its own if a short laptop screen can't fit it. */}
        <aside className="hidden lg:sticky lg:top-16 lg:block lg:max-h-[calc(100dvh-5rem)] lg:space-y-4 lg:overflow-y-auto">
          <PackageChecklist packageId={id} />
          <AdminSection title="Card preview">
            <LivePackagePreview packageId={id} />
          </AdminSection>
        </aside>
      </div>
    </AdminPage>
  );
}

/** One save for the page: says which sections are unsaved, saves all of them. */
function EditorSaveBar() {
  const actions = usePackageEditorActions();
  const { unsaved, saving, sections } = usePackageEditorState();
  const pending =
    saving || Object.values(sections).some((section) => section.pending);
  const dirty = unsaved.length > 0;
  return (
    <SaveBar
      pending={pending}
      dirty={dirty}
      disabled={!dirty}
      onSave={() => void actions?.saveAll()}
      status={
        dirty ? (
          <span>
            <span className="font-medium text-foreground">Unsaved:</span>{" "}
            {unsaved.map((key) => SECTION_LABELS[key]).join(", ")}
          </span>
        ) : undefined
      }
    />
  );
}
