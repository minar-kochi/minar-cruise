import { formatIstTime, istMinutesOfInstant } from "@/lib/datetime";
import { RootState } from "@/lib/store/adminStore";
import { TScheduleDataDayReplaceString } from "@/Types/type";
import { createSelector } from "@reduxjs/toolkit";
import { AllPackages } from "../Package/selector";
import { getPackageTitleWithTimeIfNotExists } from "@/lib/Data/manipulators/PackageManipulators";

export const Schedule = (state: RootState) => state.schedule;
export const ModalSelect = (state: RootState) => state.modalStore.isModalOpen;
export const selectModal = createSelector([ModalSelect], (state) => state);
export const CurrentSchedule = (state: RootState) =>
  state.schedule.currentDateSchedule;

/**
 * The saved row a screen is talking about.
 *
 * `null` means the admin is composing a new departure, so there is nothing
 * saved to read — the shape the old slot key could not express, because a slot
 * always named a place in the day whether or not it held a schedule.
 */
function savedSailing(
  rows: TScheduleDataDayReplaceString[],
  scheduleId: string | null,
): TScheduleDataDayReplaceString | undefined {
  if (!scheduleId) return undefined;
  return rows.find((sailing) => sailing.id === scheduleId);
}

type TSelectBoxValueLableSelector = { value: string; label: string };
export const scheduleIdAndPackageTitleSelector = createSelector(
  [CurrentSchedule, AllPackages],
  (currentSchedule, packages): TSelectBoxValueLableSelector[] =>
    // Already in departure order: the store sorts on the way in, so this reads
    // like the day's timetable.
    currentSchedule
      .filter((sailing) => sailing.scheduleStatus !== "BLOCKED")
      .map((item) => {
        const packageName = packages.find((fv) => fv.id === item.packageId);
        const title = packageName
          ? getPackageTitleWithTimeIfNotExists(
              packageName.title,
              packageName.duration,
              packageName.packageCategory,
            )
          : "";
        // `title ?? item.scheduleStatus` never fell back: the branch above
        // yields "" rather than null when no package matches, and `??` only
        // catches null and undefined.
        const name = title || item.scheduleStatus;
        // The departure is part of the label because it is now the only thing
        // distinguishing two sailings of the same package on one date — which
        // the slot uniqueness constraint used to make impossible, and which
        // this box exists to let an admin choose between.
        return {
          value: item.id,
          label: item.startsAt
            ? `${name} — ${formatIstTime(item.startsAt)}`
            : name,
        };
      }),
);

export const DefaultMergedSchedule = createSelector(
  [Schedule, (_: RootState, scheduleId: string | null) => scheduleId],
  (
    { currentDateSchedule, updatedDateSchedule, draftScheduleId },
    scheduleId,
  ): { packageId: string | null; changed: boolean } => {
    // A draft only speaks for the row it was opened on.
    const draft =
      draftScheduleId === scheduleId ? updatedDateSchedule : undefined;

    if (draft && typeof draft.packageId === "string") {
      return {
        packageId: draft.packageId,
        changed: true,
      };
    }

    return {
      packageId: savedSailing(currentDateSchedule, scheduleId)?.packageId ?? null,
      changed: false,
    };
  },
);

/**
 * The single answer to "what should the time inputs show, and has it changed?"
 *
 * There used to be three selectors here — `currentScheduleTimer`,
 * `DefaultMergedScheduleTimer` and `UpdatedSchedule` — disagreeing about which
 * slice of state was authoritative. The one wired to the inputs read
 * `currentDateSchedule`, i.e. the saved DB row, so the controlled input
 * re-rendered the stored value on every keystroke and could never change.
 *
 * `startMinutes`/`endMinutes` are what the input renders, resolved by
 * precedence: the admin's draft, then the saved schedule's instants, then the
 * selected package's default.
 *
 * `dbStartMinutes`/`dbEndMinutes` are what is actually saved, kept separate on
 * purpose. The dirty check must compare the draft against the DB, not against
 * what is rendered — otherwise prefilling a brand-new schedule from its package
 * would immediately read as "changed".
 */
export type TScheduleTimer = {
  startMinutes: number | null;
  endMinutes: number | null;
  dbStartMinutes: number | null;
  dbEndMinutes: number | null;
  source: "draft" | "schedule" | "package" | "none";
};

export const scheduleTimeDraft = createSelector(
  [
    Schedule,
    AllPackages,
    (_: RootState, scheduleId: string | null) => scheduleId,
  ],
  (
    { currentDateSchedule, updatedDateSchedule, draftScheduleId },
    packages,
    scheduleId,
  ): TScheduleTimer => {
    const saved = savedSailing(currentDateSchedule, scheduleId);
    const draft =
      draftScheduleId === scheduleId ? updatedDateSchedule : undefined;

    const dbStartMinutes = saved?.startsAt
      ? istMinutesOfInstant(saved.startsAt)
      : null;
    const dbEndMinutes = saved?.endsAt
      ? istMinutesOfInstant(saved.endsAt)
      : null;

    // The package the admin currently has selected, which may differ from the
    // one on the saved row.
    const selectedPackageId = draft?.packageId ?? saved?.packageId ?? null;
    const pkg = selectedPackageId
      ? (packages.find((p) => p.id === selectedPackageId) ?? null)
      : null;

    const pkgStart = pkg?.startMinutesIst ?? null;
    // A time of day, like every other value this timer holds: a package that
    // departs 23:00 for 210 minutes returns at 150 (02:30), not 1590. The
    // server reads an end at or before the start as the next IST day, and
    // `istMinutesSchema` rejects anything past 1439 — so the unwrapped sum made
    // every overnight package impossible to schedule.
    const pkgEnd =
      pkgStart != null && pkg?.duration != null
        ? (pkgStart + pkg.duration) % 1440
        : null;

    // `!== undefined` rather than a truthiness test: 0 is midnight, and null is
    // the admin deliberately clearing the field. Both must beat the fallbacks.
    //
    // Each field is resolved ON ITS OWN. This used to return the draft pair as
    // a whole — `draft.endMinutes ?? null` — so editing only Departs (23:00 ->
    // 22:00) blanked the Returns 02:30 that was prefilled beside it, and the
    // save was then refused for a missing return time. A field the admin has
    // not touched keeps what it was showing: the saved sailing's time, else the
    // package default — the same precedence as the branches below.
    //
    // `source` stays "draft" when EITHER field is drafted: the Add/Update
    // buttons read it as "send both times as an override", and both values
    // here are exactly what the admin sees on screen.
    const startDrafted = draft?.startMinutes !== undefined;
    const endDrafted = draft?.endMinutes !== undefined;
    if (startDrafted || endDrafted) {
      const fallback =
        dbStartMinutes !== null
          ? { start: dbStartMinutes, end: dbEndMinutes }
          : { start: pkgStart, end: pkgEnd };
      return {
        startMinutes: startDrafted
          ? (draft?.startMinutes ?? null)
          : fallback.start,
        endMinutes: endDrafted ? (draft?.endMinutes ?? null) : fallback.end,
        dbStartMinutes,
        dbEndMinutes,
        source: "draft",
      };
    }

    if (dbStartMinutes !== null) {
      return {
        startMinutes: dbStartMinutes,
        endMinutes: dbEndMinutes,
        dbStartMinutes,
        dbEndMinutes,
        source: "schedule",
      };
    }

    if (pkgStart !== null) {
      return {
        startMinutes: pkgStart,
        endMinutes: pkgEnd,
        dbStartMinutes,
        dbEndMinutes,
        source: "package",
      };
    }

    return {
      startMinutes: null,
      endMinutes: null,
      dbStartMinutes,
      dbEndMinutes,
      source: "none",
    };
  },
);

export type TIsScheduleInputsChanged = {
  isTimeOnlyChanged: Boolean;
  isPackageOnlyChanged: Boolean;
  isAllChanged: Boolean;
  packageId: Boolean;
  isTimeChanged: Boolean;
  isAnyChanged: Boolean;
};
export const isScheduleInputsChanged = createSelector(
  [
    Schedule,
    scheduleTimeDraft,
    (_: RootState, scheduleId: string | null) => scheduleId,
  ],
  (
    { currentDateSchedule, updatedDateSchedule, draftScheduleId },
    timer,
    scheduleId,
  ): TIsScheduleInputsChanged => {
    let Changed = {
      isTimeOnlyChanged: false,
      isPackageOnlyChanged: false,
      isAllChanged: false,
      packageId: false,
      isTimeChanged: false,
      isAnyChanged: false,
    };
    const saved = savedSailing(currentDateSchedule, scheduleId);
    const draft =
      draftScheduleId === scheduleId ? updatedDateSchedule : undefined;

    // if package id is changed.
    if (
      draft?.packageId !== undefined &&
      saved?.packageId !== draft?.packageId
    ) {
      Changed.packageId = true;
    }

    // Dirty-check the times by comparing the admin's draft against what is
    // saved. This used to read `updatedDateSchedule[type].startsAt` — a field
    // nothing in the app ever wrote — so for any schedule with a departure it
    // compared a real instant against undefined, reported "changed" forever,
    // and left the Update button permanently enabled.
    //
    // Only a real draft counts. A value merely prefilled from the schedule or
    // its package is not an edit.
    if (
      timer.source === "draft" &&
      (timer.startMinutes !== timer.dbStartMinutes ||
        timer.endMinutes !== timer.dbEndMinutes)
    ) {
      Changed.isTimeChanged = true;
    }

    // if time and package is changed
    if (Changed.packageId && Changed.isTimeChanged) {
      Changed.isAllChanged = true;
    }

    // if time only Change.
    if (!Changed.packageId && Changed.isTimeChanged) {
      Changed.isTimeOnlyChanged = true;
    }

    // if package only Change
    if (Changed.packageId && !Changed.isTimeOnlyChanged) {
      Changed.isPackageOnlyChanged = true;
    }

    if (Changed.packageId || Changed.isTimeOnlyChanged) {
      Changed.isAnyChanged = true;
    }
    return Changed;
  },
);
