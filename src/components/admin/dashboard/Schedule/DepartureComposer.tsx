"use client";

import { AdminSection, PanelOrSheet } from "@/components/admin/ui";
import { useAppSelector } from "@/hooks/adminStore/reducer";
import { formatDayKey } from "@/lib/datetime";
import { useId, useState } from "react";
import { cn } from "@/lib/utils";
import ScheduleButtonWrapper, { type TMissingFields } from "./ScheduleButtonWrapper";
import ScheduleSelector from "./ScheduleSelector";
import { AddDepartureFab } from "./QuickAddDeparture";

/**
 * "Add a departure": the composer for a sailing that does not exist yet
 * (`scheduleId === null`). The same two times also describe a closure, so the
 * composer has two modes — Departure and Close the boat — each showing only its
 * own fields and its one action. Mixing them (a package field, then a red
 * "Close this window" under "Add departure") read as two unrelated forms, and
 * "close this window" as "dismiss this sheet".
 *
 * `page` (the Schedule screen): an inline side panel from `lg`, and below it
 * a floating "Add departure" button (`AddDepartureFab`) that opens the same
 * fields in a bottom sheet,
 * which closes itself once the departure (or closure) is saved. `sheet` (the
 * quick panel from the sidebar, already a sheet): always inline.
 *
 * Either way the fields and buttons read and write the single `null` draft in
 * the store, exactly as before; only where they are drawn changes.
 */
type TComposerMode = "departure" | "closure";

/** Two-way segmented switch. Radios underneath, so arrow keys work. */
function ModeSwitch({
  mode,
  onChange,
}: {
  mode: TComposerMode;
  onChange: (mode: TComposerMode) => void;
}) {
  // Per instance: the Schedule page's inline composer and the sidebar's Quick
  // schedule sheet can both be mounted, and a shared radio `name` made the
  // browser treat all four radios as one group.
  const name = useId();
  const options: { value: TComposerMode; label: string }[] = [
    { value: "departure", label: "Departure" },
    { value: "closure", label: "Close the boat" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="What to add"
      className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
    >
      {options.map((o) => {
        const selected = mode === o.value;
        return (
          <label
            key={o.value}
            className={cn(
              "flex h-11 cursor-pointer items-center justify-center rounded-md text-sm font-medium transition-colors duration-150 sm:h-10",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              selected
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={selected}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.label}
          </label>
        );
      })}
    </div>
  );
}

export default function DepartureComposer({
  variant = "page",
}: {
  variant?: "page" | "sheet";
}) {
  const date = useAppSelector((state) => state.schedule.date);
  // Keyed by date: marks from an attempt on one day do not follow to the next.
  return (
    <Composer
      key={date}
      dateLabel={formatDayKey(date, "dateLong")}
      variant={variant}
    />
  );
}

function Composer({
  dateLabel,
  variant,
}: {
  dateLabel: string;
  variant: "page" | "sheet";
}) {
  const [errors, setErrors] = useState<TMissingFields>({});
  const [mode, setMode] = useState<TComposerMode>("departure");
  const switchMode = (next: TComposerMode) => {
    setMode(next);
    setErrors({});
  };
  const title = mode === "closure" ? "Close the boat" : "Add a departure";
  const description =
    mode === "closure"
      ? `On ${dateLabel}. Nothing can be booked or scheduled in these hours until you reopen them.`
      : `On ${dateLabel}.`;

  const fields = (
    <div className="space-y-4">
      <ModeSwitch mode={mode} onChange={switchMode} />
      <ScheduleSelector scheduleId={null} errors={errors} mode={mode} />
    </div>
  );

  if (variant === "sheet") {
    return (
      <AdminSection title={title} description={description}>
        <div className="space-y-4">
          {fields}
          <ScheduleButtonWrapper
            scheduleId={null}
            label="New departure"
            onInvalid={setErrors}
            mode={mode}
            layout="stack"
          />
        </div>
      </AdminSection>
    );
  }

  return (
    <PanelOrSheet
      title={title}
      description={description}
      // Below lg: a floating button, not a full-width one in the page flow.
      trigger={<AddDepartureFab />}
      footer={({ close }) => (
        <ScheduleButtonWrapper
          scheduleId={null}
          label="New departure"
          onInvalid={setErrors}
          layout="stack"
          onDone={close}
          mode={mode}
        />
      )}
    >
      {({ inSheet }) =>
        inSheet ? (
          // The sheet carries the title and description; the action is its footer.
          fields
        ) : (
          <AdminSection title={title} description={description}>
            <div className="space-y-4">
              {fields}
              {/* A 22rem column from lg: the one action runs full width. */}
              <ScheduleButtonWrapper
                scheduleId={null}
                label="New departure"
                onInvalid={setErrors}
                mode={mode}
                layout="stack"
              />
            </div>
          </AdminSection>
        )
      }
    </PanelOrSheet>
  );
}
