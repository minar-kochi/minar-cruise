"use client";

import {
  ActionBar,
  AdminDialog,
  FormField,
  ToggleList,
  ToggleRow,
} from "@/components/admin/ui";
import { trpc } from "@/app/_trpc/client";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { $Enums } from "@prisma/client";
import { useEffect, useState } from "react";
import {
  ACTIVITY_OPTIONS,
  CATEGORY_LABEL,
  EMPTY_FILTERS,
  GROUP_LABEL,
  LAST_SAILED_LABEL,
  MONTHS,
  type TCustomerFilters,
} from "./customerFilters";

const ANY = "ANY";

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-10 transition-colors duration-150 md:h-8",
        on &&
          "border-primary/40 bg-brand-subtle font-medium text-brand-subtle-foreground hover:bg-brand-subtle hover:text-brand-subtle-foreground",
      )}
    >
      {children}
    </Button>
  );
}

/**
 * Every filter beyond search and the segment tabs, edited as a draft and
 * applied in one go, so the list does not jump on every tap.
 */
export function MoreFiltersDialog({
  open,
  onOpenChange,
  value,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: TCustomerFilters;
  onApply: (next: TCustomerFilters) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  const set = (patch: Partial<TCustomerFilters>) => setDraft((d) => ({ ...d, ...patch }));
  // Only fetched once the panel is opened; cached with the person set.
  const { data: packages } = trpc.admin.people.packages.useQuery(undefined, {
    enabled: open,
    staleTime: 60_000,
  });

  // Packages on offer: all of them, or only those of the picked types.
  const offered = (packages ?? []).filter(
    (k) => draft.categories.length === 0 || draft.categories.includes(k.category),
  );

  /** Changing the types drops any picked package they no longer cover. */
  function toggleCategory(c: $Enums.PACKAGE_CATEGORY) {
    setDraft((d) => {
      const categories = d.categories.includes(c)
        ? d.categories.filter((x) => x !== c)
        : [...d.categories, c];
      const allowed = new Set(
        (packages ?? [])
          .filter((k) => categories.length === 0 || categories.includes(k.category))
          .map((k) => k.id),
      );
      return { ...d, categories, packageIds: d.packageIds.filter((id) => allowed.has(id)) };
    });
  }
  const activity =
    ACTIVITY_OPTIONS.find(
      (o) =>
        (o.within && o.within === draft.activeWithinDays) ||
        (o.olderThan && o.olderThan === draft.inactiveForDays),
    )?.value ?? ANY;

  return (
    <AdminDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Filter people"
      description="Combine as many as you like. Everyone shown matches all of them."
      footer={
        <ActionBar
          secondary={
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDraft({ ...EMPTY_FILTERS, q: draft.q, segment: draft.segment })}
              >
                Clear filters
              </Button>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
            </>
          }
          primary={
            <Button
              type="button"
              onClick={() => {
                onApply(draft);
                onOpenChange(false);
              }}
            >
              Show results
            </Button>
          }
        />
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="f-activity" label="Last tried to book or booked">
            <Select
              value={activity}
              onValueChange={(v) => {
                const o = ACTIVITY_OPTIONS.find((x) => x.value === v);
                set({ activeWithinDays: o?.within ?? null, inactiveForDays: o?.olderThan ?? null });
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACTIVITY_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>

          <FormField id="f-last-sailed" label="Last sailed">
            <Select
              value={draft.lastSailed ?? ANY}
              onValueChange={(v) =>
                set({ lastSailed: v === ANY ? null : (v as TCustomerFilters["lastSailed"]) })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any time</SelectItem>
                {Object.entries(LAST_SAILED_LABEL).map(([v, label]) => (
                  <SelectItem key={v} value={v}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>

          <FormField id="f-month" label="Sailed in" help="Any year. Good for anniversaries.">
            <Select
              value={draft.sailMonth ? String(draft.sailMonth) : ANY}
              onValueChange={(v) => set({ sailMonth: v === ANY ? null : Number(v) })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>Any month</SelectItem>
                {MONTHS.map((m, i) => (
                  <SelectItem key={m} value={String(i + 1)}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        </div>

        {/*
          One filter, narrowed in two steps: the type limits which packages are
          offered, and picking packages refines within it. Picking a package of
          another type is impossible, so "Breakfast + Dinner cruise" (people who
          took both) cannot be built by accident.
        */}
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Cruise type</legend>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(CATEGORY_LABEL) as $Enums.PACKAGE_CATEGORY[]).map((c) => {
              const on = draft.categories.includes(c);
              return (
                <Chip key={c} on={on} onClick={() => toggleCategory(c)}>
                  {CATEGORY_LABEL[c]}
                </Chip>
              );
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Package they took</legend>
          <p className="mb-2 text-xs text-muted-foreground">
            {draft.categories.length
              ? `Only ${draft.categories.map((c) => CATEGORY_LABEL[c]).join(" and ")} packages. Leave all unpicked to match any of them.`
              : "Paid bookings, past or coming up. Pick several to match any of them."}
          </p>
          {packages === undefined ? (
            <p className="text-sm text-muted-foreground">Loading packages…</p>
          ) : offered.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nobody has booked a package of this type yet.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {offered.map((k) => {
                const on = draft.packageIds.includes(k.id);
                return (
                  <Chip
                    key={k.id}
                    on={on}
                    onClick={() =>
                      set({
                        packageIds: on
                          ? draft.packageIds.filter((x) => x !== k.id)
                          : [...draft.packageIds, k.id],
                      })
                    }
                  >
                    {k.title}
                    <span className="ml-1.5 tabular-nums text-muted-foreground">{k.people}</span>
                  </Chip>
                );
              })}
            </div>
          )}
        </fieldset>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Who they came with</legend>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(GROUP_LABEL) as NonNullable<TCustomerFilters["group"]>[]).map((g) => (
              <Chip
                key={g}
                on={draft.group === g}
                onClick={() => set({ group: draft.group === g ? null : g })}
              >
                {GROUP_LABEL[g]}
              </Chip>
            ))}
          </div>
        </fieldset>

        <ToggleList>
          <ToggleRow
            id="f-callable"
            label="Has a phone number"
            description="Only people staff can actually ring."
            checked={draft.callableOnly}
            onCheckedChange={(v) => set({ callableOnly: v })}
          />
          <ToggleRow
            id="f-hide"
            label="Not already on the call list"
            description="Hide people someone is already working on."
            checked={draft.hideOnCallList}
            onCheckedChange={(v) => set({ hideOnCallList: v })}
          />
        </ToggleList>
      </div>
    </AdminDialog>
  );
}
