import { istToday } from "@/lib/datetime";
import { TScheduleState } from "./ScheduleSlice";
import { TScheduleDraft } from "@/Types/Schedule/ScheduleSelect";

/**
 * An untouched draft.
 *
 * Every field is `undefined` rather than absent, because `undefined` is a
 * meaningful state here — it says "inherit the saved schedule, or the package's
 * default" — and is distinct from `null`, the admin clearing the input.
 *
 * This replaces `resetUpdates`, which was five booleans, one per slot. The form
 * edits one departure at a time and `draftScheduleId` says which, so there is
 * one draft and one dirty flag to reset.
 */
export const emptyScheduleDraft: TScheduleDraft = {
  packageId: undefined,
  startMinutes: undefined,
  endMinutes: undefined,
};

export const initialState: Required<TScheduleState> = {
  AllSchedulesByDate: {},
  SchedulesWithBookingData: {},
  currentDateSchedule: [],
  ScheduleDataRaw: [],
  date: istToday(),
  isPopOverDateOpened: false,
  isChangedUpdated: false,
  upComingSchedules: [],
  draftScheduleId: null,
  updatedDateSchedule: { ...emptyScheduleDraft },
};
