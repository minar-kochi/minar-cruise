"use client";

import { trpc } from "@/app/_trpc/client";
import {
  AdminSection,
  ChoiceGroup,
  FormError,
  SectionSkeleton,
  ToggleList,
  ToggleRow,
} from "@/components/admin/ui";
import { Input } from "@/components/ui/input";
import { formatIstMinutes } from "@/lib/datetime";
import { isPackageStatusExclusive } from "@/lib/validators/Package";
import { useEffect, useMemo, useRef, useState } from "react";
import { PackageTabError } from "./PackageFormParts";
import { useEditorSection, type SectionSave } from "./PackageEditorContext";

/**
 * The three states `minNewBookingCount` can be in. The database encodes these
 * as null / 0 / n; the operator only ever sees these three choices.
 */
type MinGuestsMode = "default" | "none" | "custom";

/** Everything the two sections edit, as the inputs hold it. */
type Draft = {
  useDefaultLeadTime: boolean;
  leadTime: string;
  minGuestsMode: MinGuestsMode;
  minGuests: string;
  isBookableOnline: boolean;
  onlyScheduledSailings: boolean;
  showInCarousel: boolean;
  showInSpecialSection: boolean;
  isVisible: boolean;
};

export default function PackageSettingsForm({
  packageId,
}: {
  packageId: string;
}) {
  const utils = trpc.useUtils();
  const {
    data,
    isLoading,
    error: loadError,
    refetch,
    isRefetching,
  } = trpc.admin.packages.getPackageContent.useQuery({
    id: packageId,
  });

  // Only the settings slice of the shared query. Seeding from `data` itself
  // meant saving Details or Amenities (which refetch the same query) reset
  // every choice here that was not saved yet.
  const savedJson = data
    ? JSON.stringify({
        useDefaultLeadTime: data.minLeadTimeHours === null,
        leadTime: String(
          data.minLeadTimeHours ?? data.defaults.defaultMinLeadTimeHours,
        ),
        minGuestsMode: (data.minNewBookingCount === null
          ? "default"
          : data.minNewBookingCount === 0
            ? "none"
            : "custom") as MinGuestsMode,
        minGuests: String(
          data.minNewBookingCount && data.minNewBookingCount > 0
            ? data.minNewBookingCount
            : data.defaults.defaultMinNewBookingCount,
        ),
        isBookableOnline: data.isBookableOnline,
        onlyScheduledSailings: data.onlyScheduledSailings,
        showInCarousel: data.showInCarousel,
        showInSpecialSection: data.showInSpecialSection,
        isVisible: data.isVisible,
      } satisfies Draft)
    : null;
  // What the form shows for the saved row. The save bar compares against it.
  const saved = useMemo(
    () => (savedJson ? (JSON.parse(savedJson) as Draft) : null),
    [savedJson],
  );

  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previousSaved = useRef<Draft | null>(null);
  // After our own save the form takes the saved row as-is (normalised numbers
  // included), even if the row came back unchanged.
  const adoptNext = useRef(false);
  const [seedGeneration, setSeedGeneration] = useState(0);

  useEffect(() => {
    if (!saved) return;
    const prev = previousSaved.current;
    previousSaved.current = saved;
    if (adoptNext.current) {
      adoptNext.current = false;
      setDraft(saved);
      return;
    }
    // Per field: follow the server unless the admin has changed that field
    // and not saved it yet (the same rule as react-hook-form's keepDirtyValues).
    setDraft((current) => {
      if (!current || !prev) return saved;
      const next = { ...saved };
      for (const key of Object.keys(saved) as (keyof Draft)[]) {
        if (current[key] !== prev[key]) {
          (next as Record<keyof Draft, unknown>)[key] = current[key];
        }
      }
      return next;
    });
  }, [saved, seedGeneration]);

  const { mutateAsync: saveSettings, isPending, error: saveError } =
    trpc.admin.packages.updatePackageSettings.useMutation({
      async onSuccess() {
        await utils.admin.packages.getPackageContent.invalidate({
          id: packageId,
        });
      },
    });

  const draftRef = useRef(draft);
  draftRef.current = draft;

  const save: SectionSave = async ({ publish }) => {
    const d = draftRef.current;
    if (!d) return null;
    setError(null);

    let leadTimeValue: number | null = null;
    if (!d.useDefaultLeadTime) {
      const parsed = Number(d.leadTime);
      if (!Number.isFinite(parsed) || parsed < 0) {
        const message = "Booking closes must be a number of hours, 0 or more.";
        setError(message);
        return message;
      }
      leadTimeValue = parsed;
    }

    // Kept as-is rather than cleared when the package is limited to scheduled
    // sailings: the rule is ignored in that mode, and switching back should
    // restore what the admin had.
    let minGuestsValue: number | null = null;
    if (d.minGuestsMode === "none") {
      // 0 is the sentinel for "no minimum"; null would mean "use the default".
      minGuestsValue = 0;
    } else if (d.minGuestsMode === "custom") {
      const parsed = Number(d.minGuests);
      if (!Number.isInteger(parsed) || parsed < 1) {
        const message = "Minimum guests must be a whole number of 1 or more.";
        setError(message);
        return message;
      }
      minGuestsValue = parsed;
    }

    try {
      await saveSettings({
        id: packageId,
        minLeadTimeHours: leadTimeValue,
        minNewBookingCount: minGuestsValue,
        isBookableOnline: d.isBookableOnline,
        onlyScheduledSailings: d.onlyScheduledSailings,
        showInCarousel: d.showInCarousel,
        showInSpecialSection: d.showInSpecialSection,
        isVisible: publish ? true : d.isVisible,
      });
      adoptNext.current = true;
      setSeedGeneration((n) => n + 1);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Save failed.";
    }
  };

  // Only meaningful for the custom choices: a hidden custom value that differs
  // from the saved one is not a change the operator made.
  const dirty =
    !!draft &&
    !!saved &&
    (draft.useDefaultLeadTime !== saved.useDefaultLeadTime ||
      (!draft.useDefaultLeadTime && draft.leadTime !== saved.leadTime) ||
      draft.minGuestsMode !== saved.minGuestsMode ||
      (draft.minGuestsMode === "custom" &&
        draft.minGuests !== saved.minGuests) ||
      draft.isBookableOnline !== saved.isBookableOnline ||
      draft.onlyScheduledSailings !== saved.onlyScheduledSailings ||
      draft.showInCarousel !== saved.showInCarousel ||
      draft.showInSpecialSection !== saved.showInSpecialSection ||
      draft.isVisible !== saved.isVisible);

  useEditorSection("settings", { dirty, pending: isPending }, save);

  if (loadError && !data) {
    return (
      <PackageTabError
        title="Couldn't load this package's settings"
        message={loadError.message}
        onRetry={() => refetch()}
        retrying={isRefetching}
      />
    );
  }

  if (isLoading || !data || !saved || !draft) {
    return <SectionSkeleton sections={2} rows={3} />;
  }

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));

  const defaults = data.defaults;
  // A whole-boat charter is never sold online, whatever the column says: the
  // server forces it false on save, so the box is shown unticked and locked
  // rather than offering a choice that would be silently overridden.
  const isExclusive = isPackageStatusExclusive(data.packageCategory);
  const usualTime = formatIstMinutes(data.startMinutesIst);
  const minGuestsNow =
    draft.minGuestsMode === "default"
      ? defaults.defaultMinNewBookingCount
      : draft.minGuestsMode === "none"
        ? null
        : Number(draft.minGuests) || null;

  return (
    <div className="space-y-4">
      <AdminSection
        title="Booking rules"
        description={
          <>
            This package only.{" "}
            <span className="font-medium text-foreground">Use default</span>{" "}
            follows{" "}
            <span className="font-medium text-foreground">Booking rules</span>{" "}
            in Settings and changes with it.
          </>
        }
      >
        <div className="space-y-4">
          <ChoiceGroup
            name="bookableDates"
            legend="Bookable dates"
            help="Customers never choose a departure time. They book a sailing you scheduled, or open a new one at this package's usual time."
            value={draft.onlyScheduledSailings ? "scheduled" : "any"}
            onChange={(v) => set("onlyScheduledSailings", v === "scheduled")}
            options={[
              {
                value: "any",
                label: "Any date",
                description: `Customers can pick any date. If nothing is scheduled that day, ${
                  minGuestsNow
                    ? `a party of ${minGuestsNow} or more`
                    : "any party"
                } opens a new sailing at ${usualTime}.`,
              },
              {
                value: "scheduled",
                label: "Only the sailings I schedule",
                description:
                  "Customers see only the dates you add in Schedule. For one-off events, for example a New Year's Eve cruise on 31 December.",
              },
            ]}
          />

          {/* Two short choices: side by side on a wide screen. */}
          <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
          <ChoiceGroup
            name="leadTime"
            legend="Booking closes"
            help="How long before departure this cruise stops accepting bookings."
            value={draft.useDefaultLeadTime ? "default" : "custom"}
            onChange={(v) => set("useDefaultLeadTime", v === "default")}
            options={[
              {
                value: "default",
                label: `Use default (${defaults.defaultMinLeadTimeHours} hours before)`,
              },
              {
                value: "custom",
                label: "Custom",
                addon: (
                  <>
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="0.5"
                      aria-label="Hours before departure"
                      value={draft.leadTime}
                      disabled={draft.useDefaultLeadTime}
                      onChange={(e) => set("leadTime", e.target.value)}
                      className="h-9 w-24 bg-background tabular-nums"
                    />
                    <span className="text-sm text-muted-foreground">
                      hours before
                    </span>
                  </>
                ),
              },
            ]}
          />

          <ChoiceGroup
            name="minGuests"
            legend="Minimum guests"
            help={
              draft.onlyScheduledSailings
                ? "Not used: customers can only book the sailings you schedule, so nobody opens a new one."
                : "Only applies when a customer opens a brand-new sailing on a date with no schedule yet. The sailing runs at this package's usual time."
            }
            disabled={draft.onlyScheduledSailings}
            value={draft.minGuestsMode}
            onChange={(v) => set("minGuestsMode", v)}
            options={[
              {
                value: "default",
                label: `Use default (${defaults.defaultMinNewBookingCount} guests)`,
              },
              {
                value: "none",
                label: "No minimum",
                description: "Sails with any party size.",
              },
              {
                value: "custom",
                label: "Custom",
                addon: (
                  <>
                    <Input
                      type="number"
                      inputMode="numeric"
                      aria-label="Minimum guests"
                      value={draft.minGuests}
                      disabled={draft.minGuestsMode !== "custom"}
                      onChange={(e) => set("minGuests", e.target.value)}
                      className="h-9 w-24 bg-background tabular-nums"
                    />
                    <span className="text-sm text-muted-foreground">guests</span>
                  </>
                ),
              },
            ]}
          />
          </div>
        </div>
      </AdminSection>

      <AdminSection
        title="Visibility"
        description="Where it appears on the site, and whether it can be booked online."
      >
        <ToggleList>
          <ToggleRow
            id="isVisible"
            label="Show this package on the public site"
            description={
              draft.isVisible
                ? "Unticking removes it from the home carousel, search and the nav menu, and its page returns 404. Booking links already issued keep working."
                : "Hidden: nobody can find or book it on the site. Tick this, or use Publish, once it is ready."
            }
            checked={draft.isVisible}
            onCheckedChange={(v) => set("isVisible", v)}
          />
          <ToggleRow
            id="showInCarousel"
            label="Show in the package carousel"
            description={
              draft.isVisible
                ? "The carousel on the home page and on every package page, plus the home page's main package grid."
                : "Has no effect while the package is hidden."
            }
            checked={draft.showInCarousel}
            disabled={!draft.isVisible}
            onCheckedChange={(v) => set("showInCarousel", v)}
          />
          <ToggleRow
            id="showInSpecialSection"
            label="Show in Special Cruises"
            description={
              draft.isVisible
                ? "The home page's Special Cruises section. Both placements can be on at once."
                : "Has no effect while the package is hidden."
            }
            checked={draft.showInSpecialSection}
            disabled={!draft.isVisible}
            onCheckedChange={(v) => set("showInSpecialSection", v)}
          />
          <ToggleRow
            id="isBookableOnline"
            label="Bookable online"
            description={
              isExclusive
                ? "Exclusive packages are whole-boat charters arranged directly, so they are never bookable online."
                : "Unticking keeps the package listed but stops online booking, for enquiry-only cruises. Upcoming sailings already scheduled for it switch with it."
            }
            checked={isExclusive ? false : draft.isBookableOnline}
            disabled={isExclusive}
            onCheckedChange={(v) => set("isBookableOnline", v)}
          />
        </ToggleList>
      </AdminSection>

      <FormError>{error ?? saveError?.message}</FormError>
    </div>
  );
}
