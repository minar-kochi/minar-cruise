import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAppDispatch, useAppSelector } from "@/hooks/adminStore/reducer";
import { getPackageTitleWithTimeIfNotExists } from "@/lib/Data/manipulators/PackageManipulators";
import { setUpdatableScheduleDate } from "@/lib/features/schedule/ScheduleSlice";
import { DefaultMergedSchedule } from "@/lib/features/schedule/selector";
import { AllPackages } from "@/lib/features/Package/selector";
import { cn } from "@/lib/utils";
import type { TSailingProps } from "./ScheduleSelector";

/**
 * Which package a departure runs.
 *
 * The options were `OrganizedPackage[slot]` — the packages of the slot this box
 * belonged to. A schedule has no slot to narrow by any more, so every package is
 * offerable at every time; which times are sensible for a package is what
 * `startMinutesIst` prefills, not what the option list restricts.
 *
 * Extra props (id, aria-*, className) land on the trigger, so this can be the
 * single control inside a `FormField`.
 */
export default function ScheduleSelect({
  scheduleId,
  className,
  ...triggerProps
}: TSailingProps & {
  id?: string;
  className?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  const packages = useAppSelector(AllPackages);
  const saved = useAppSelector((state) =>
    state.schedule.currentDateSchedule.find((row) => row.id === scheduleId),
  );
  const defaultSelect = useAppSelector((state) =>
    DefaultMergedSchedule(state, scheduleId),
  );

  const dispatch = useAppDispatch();

  // `getOrganizedPackages` pushes an EXCLUSIVE package into several groups, so
  // the flattened list repeats it. Harmless for lookups by id, but a repeated
  // <SelectItem> is a duplicate React key and a duplicate row on screen.
  const options = packages.filter(
    (item, index) => packages.findIndex((other) => other.id === item.id) === index,
  );

  // A closure belongs to the boat, not to a package — there is nothing to pick.
  return saved?.scheduleStatus === "BLOCKED" ? null : (
    <Select
      key={`select-ScheduleSelect-select-button-${scheduleId ?? "new"}`}
      defaultValue={saved?.packageId ?? "false"}
      value={defaultSelect.packageId ?? "false"}
      onValueChange={(value) => {
        if (value === "false") return;
        dispatch(setUpdatableScheduleDate({ packageId: value, scheduleId }));
      }}
    >
      <SelectTrigger
        {...triggerProps}
        className={cn(
          // 44px below sm, level with the time inputs beside it.
          "h-11 w-full sm:h-10",
          defaultSelect.packageId == null && "text-muted-foreground",
          className,
        )}
      >
        <SelectValue placeholder="Choose a package" />
      </SelectTrigger>
      <SelectContent sticky="always">
        <SelectItem value={"false"} key={`select-item-empty`} disabled>
          Choose a package
        </SelectItem>
        {options.map((item) => {
          const title = getPackageTitleWithTimeIfNotExists(
            item.title,
            item.duration,
            item.packageCategory,
          );
          const isSaved = saved?.packageId === item.id;
          return (
            <SelectItem value={item.id} key={`select-item-${item.id}`}>
              {title}
              {isSaved ? (
                <span className="ml-2 text-xs text-muted-foreground">
                  (saved)
                </span>
              ) : null}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
