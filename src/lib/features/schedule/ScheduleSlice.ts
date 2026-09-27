import { type IstDayKey } from "@/lib/datetime";
import { sortSailingsByDeparture } from "@/lib/helpers/organizedData";
import {
  GroupedSchedulePackageData,
  TExcludedOrganizedUpComingSchedule,
  TScheduleDraft,
  InfinitySchedulesWithBookingCount,
  InfinitySchedulePackageData,
  GroupedScheduleWithBookingCount,
} from "@/Types/Schedule/ScheduleSelect";
import { TScheduleDataDayReplaceString } from "@/Types/type";
import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import { emptyScheduleDraft, initialState } from "./initialState";
import { $Enums } from "@prisma/client";

export type TScheduleUtilsState = {
  /**
   * Popover state variable
   */
  isPopOverDateOpened: boolean;
};

export type TScheduleState = {
  /**
   * Date that is selected and currentDateSchedule is synced with.
   *
   * Branded so `tsc` finds any raw string reaching it. An ISO instant and an
   * IST day key are both `string` to the compiler, and mixing them is the
   * original bug this migration exists to remove.
   */
  date: IstDayKey;
  /**
   * The near-future sailings, flat and in running order, for the calendar dots.
   *
   * Five slot-named arrays until 2026-08-decouple-slots. One entry is now one
   * departure rather than one date-in-a-slot, so several entries can share a
   * `date` and the calendar dedupes for display.
   */
  upComingSchedules: TExcludedOrganizedUpComingSchedule;
  /**
   * The saved sailings for `date`, in departure order — synced with the
   * database, never edited in place.
   *
   * A record of five optional slots until 2026-08-decouple-slots. A list is now
   * the only shape that can hold a day: two evening cruises at 15:30 and 17:30
   * are two rows with nothing but their time windows to tell them apart.
   */
  currentDateSchedule: TScheduleDataDayReplaceString[];
  ScheduleDataRaw: TScheduleDataDayReplaceString[] | [];
  /**
   * Which saved sailing `updatedDateSchedule` belongs to.
   *
   * `null` means the draft is composing a NEW departure rather than editing an
   * existing one. This is what the slot name used to do — identify the row a
   * half-finished edit applies to — and it has to be carried explicitly now
   * that a date can hold several rows of the same package.
   */
  draftScheduleId: string | null;
  /**
   * Locally Store and Changeable Date schedule.
   *
   * ONE draft, for the row named by `draftScheduleId`. The admin edits one
   * departure at a time; five parallel drafts only existed because the form was
   * five fixed slots rendered at once.
   */
  updatedDateSchedule: TScheduleDraft;
  /**
   * Whether the active draft holds unsaved edits.
   *
   * Advisory only: whether a save would actually change anything is
   * `isScheduleInputsChanged`, which compares the draft against the saved row.
   * This flag is the cheaper "has the admin touched this form" question.
   */
  isChangedUpdated: boolean;
  AllSchedulesByDate: GroupedSchedulePackageData;
  SchedulesWithBookingData: GroupedScheduleWithBookingCount;
} & TScheduleUtilsState;

/**
 * Forget a sailing that no longer exists in the database.
 *
 * Both deletion paths — unblocking a BLOCKED row and deleting a schedule
 * outright — reduce to this now: the row is identified by its id, so there is
 * no longer a per-slot variant of "remove it".
 *
 * Dropping the calendar entry by schedule id is what makes this correct for
 * dates carrying several departures. The per-slot version removed the whole
 * date from the slot's list, which was right only while a slot held at most one
 * schedule; done today it would unmark a date whose other sailings still run.
 */
function forgetSailing(
  state: TScheduleState,
  scheduleId: string,
  day: IstDayKey,
) {
  if (state.date === day) {
    state.currentDateSchedule = state.currentDateSchedule.filter(
      (sailing) => sailing.id !== scheduleId,
    );
  }
  state.upComingSchedules = state.upComingSchedules.filter(
    (upcoming) => upcoming.scheduleId !== scheduleId,
  );
  // A draft editing a row that has just been deleted has nothing left to apply to.
  if (state.draftScheduleId === scheduleId) {
    state.draftScheduleId = null;
    state.updatedDateSchedule = { ...emptyScheduleDraft };
    state.isChangedUpdated = false;
  }
}

/** Start a fresh draft when the admin moves to a different row. */
function retargetDraft(state: TScheduleState, scheduleId: string | null) {
  if (state.draftScheduleId === scheduleId) return;
  state.draftScheduleId = scheduleId;
  state.updatedDateSchedule = { ...emptyScheduleDraft };
  state.isChangedUpdated = false;
}

const scheduleSlice = createSlice({
  name: "schedule",
  initialState,
  reducers: {
    setScheduleForBooking: {
      reducer(
        state,
        action: PayloadAction<{ data: GroupedScheduleWithBookingCount }>,
      ) {
        state.SchedulesWithBookingData = action.payload.data;
      },
      prepare(data: InfinitySchedulesWithBookingCount[] | undefined) {
        const unformattedSchedulesArray =
          data?.flatMap((item) => item.response) ?? [];

        const uniqueScheduleKeys = new Set();
        const uniqueSchedules = unformattedSchedulesArray?.filter((item) => {
          const key = `${item.day}-${item.id}`;
          if (uniqueScheduleKeys.has(key)) return false;
          uniqueScheduleKeys.add(key);
          return true;
        });

        const formattedScheduleArray = uniqueSchedules?.reduce(
          (acc, schedule) => {
            // `schedule.day` is already an IstDayKey. The old expression
            // round-tripped it through a Date and back, which is a no-op only
            // under TZ=UTC.
            const dateKey = schedule.day;
            (acc[dateKey] = acc[dateKey] || [])?.push(schedule);
            return acc;
          },
          {} as GroupedScheduleWithBookingCount,
        );

        for (const dateKey of Object.keys(formattedScheduleArray)) {
          formattedScheduleArray[dateKey] = sortSailingsByDeparture(
            formattedScheduleArray[dateKey],
          );
        }

        return {
          payload: {
            data: formattedScheduleArray,
          },
        };
      },
    },
    setAllScheduleByDate: {
      reducer(
        state,
        action: PayloadAction<{ data: GroupedSchedulePackageData }>,
      ) {
        state.AllSchedulesByDate = action.payload.data;
      },
      prepare(data: InfinitySchedulePackageData[] | undefined) {
        let organizedSchedules = data?.flatMap((item) => item.schedules) ?? [];
        const seen = new Set<string>();

        const uniqueSchedules = organizedSchedules.filter((schedule) => {
          const key = `${schedule.day}-${schedule.id}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        const groupedSchedules = uniqueSchedules.reduce((acc, schedule) => {
          // `schedule.day` is already an IstDayKey. The old expression round-tripped
          // it through a Date and back, which is a no-op only under TZ=UTC.
          const dateKey = schedule.day;
          (acc[dateKey] = acc[dateKey] || [])?.push(schedule);
          return acc;
        }, {} as GroupedSchedulePackageData);

        // A day's rows have no implicit order any more — there is no slot
        // sequence to fall back on — so the departure instant is the order.
        for (const dateKey of Object.keys(groupedSchedules)) {
          groupedSchedules[dateKey] = sortSailingsByDeparture(
            groupedSchedules[dateKey],
          );
        }

        return {
          payload: { data: groupedSchedules },
        };
      },
    },

    /**
     * @param state TSchedule
     * @param action string {YYYY-MM-DD} format string
     */
    setDate(state, action: PayloadAction<IstDayKey>) {
      state.date = action.payload;
    },
    /**
     * set the Current Schedule according to the selected Date.
     * @param action
     */

    setCurrentScheduleDate: {
      /**
       * Special type how this works is return of prepare will get back into reducer.
       * @param state
       * @param action
       */
      reducer(state, action: PayloadAction<TScheduleDataDayReplaceString[]>) {
        state.currentDateSchedule = action.payload;
        // A draft belongs to a row on the day being left behind, so it cannot
        // survive the switch.
        state.draftScheduleId = null;
        state.updatedDateSchedule = { ...emptyScheduleDraft };
        state.isChangedUpdated = false;
      },
      /**
       * return data of the prepare is given back to the reducer to change the state,
       * do not calculate complex stuff in reducer it should be calculated in prepare func.
       * @param data TScheduleDataDayReplaceString
       * @returns
       */
      prepare(data: TScheduleDataDayReplaceString[] | null) {
        return { payload: data ? sortSailingsByDeparture(data) : [] };
      },
    },
    /**
     * A BLOCKED row has been lifted — the schedule it stood for is gone.
     */
    setSyncDatabaseDeleteSchedule: {
      reducer(
        state,
        action: PayloadAction<{ scheduleId: string; updatingDate: IstDayKey }>,
      ) {
        const { scheduleId, updatingDate } = action.payload;
        forgetSailing(state, scheduleId, updatingDate);
      },
      prepare(data: TScheduleDataDayReplaceString) {
        // `data.day` is already an IstDayKey — the store is keyed by IST day.
        return {
          payload: { scheduleId: data.id, updatingDate: data.day },
        };
      },
    },
    setSyncDatabaseUpdatesScheduleCreation: {
      reducer(
        state,
        action: PayloadAction<{
          updatingDate: IstDayKey;
          schedule: TScheduleDataDayReplaceString;
          scheduleStatus: $Enums.SCHEDULE_STATUS;
        }>,
      ) {
        const { schedule, scheduleStatus, updatingDate } = action.payload;

        //if dates are eq then add to the current date schedule.
        if (state.date === updatingDate) {
          // Upsert rather than append: the Update button dispatches this too,
          // and it re-sends a row already on screen. Slot assignment used to
          // make that collapse for free.
          const rows = state.currentDateSchedule.filter(
            (sailing) => sailing.id !== schedule.id,
          );
          rows.push(schedule);
          state.currentDateSchedule = sortSailingsByDeparture(rows);
        }

        // Same upsert for the calendar list, and for the same reason: an update
        // re-announces a sailing that is already listed, and appending blindly
        // would leave the old window sitting next to the new one.
        state.upComingSchedules = state.upComingSchedules.filter(
          (upcoming) => upcoming.scheduleId !== schedule.id,
        );
        state.upComingSchedules.push({
          scheduleId: schedule.id,
          date: updatingDate,
          startsAt: schedule.startsAt,
          endsAt: schedule.endsAt,
          status: scheduleStatus,
        });
      },
      prepare(data: TScheduleDataDayReplaceString) {
        // `data.day` is already an IstDayKey — the store is keyed by IST day.
        return {
          payload: {
            updatingDate: data.day,
            schedule: data,
            scheduleStatus: data.scheduleStatus,
          },
        };
      },
    },
    /**
     * A schedule has been deleted outright. Identical to
     * `setSyncDatabaseDeleteSchedule` now that a row is removed by its id — the
     * two only ever differed in which slot bookkeeping they did.
     */
    setSyncDatabaseUpdatesScheduleDeletion: {
      reducer(
        state,
        action: PayloadAction<{ scheduleId: string; updatingDate: IstDayKey }>,
      ) {
        const { scheduleId, updatingDate } = action.payload;
        forgetSailing(state, scheduleId, updatingDate);
      },
      prepare(data: TScheduleDataDayReplaceString) {
        // `data.day` is already an IstDayKey — the store is keyed by IST day.
        return {
          payload: { scheduleId: data.id, updatingDate: data.day },
        };
      },
    },
    /**
     * if there is boolean then it will set the boolean or else it will toggle the previous state.
     * @param action boolean | null
     * @returns
     */
    setPopOverDateToggle(state, action: PayloadAction<boolean | null>) {
      // if there is action then use the action
      if (typeof action?.payload === "boolean") {
        state.isPopOverDateOpened = action?.payload;
      } else {
        //or use the toggle the previous state.
        state.isPopOverDateOpened = !state.isPopOverDateOpened;
      }
    },
    /**
     * set the upComing sailings that the calendar marks dates from.
     * @param action {TExcludedOrganizedUpComingSchedule}
     */
    setInitialOrganizedScheduleDates(
      state,
      action: PayloadAction<TExcludedOrganizedUpComingSchedule>,
    ) {
      state.upComingSchedules = action.payload;
    },

    /**
     * Point the draft at a departure and set its package.
     *
     * `scheduleId` is null when the admin is composing a new departure rather
     * than re-pointing an existing one.
     */
    setUpdatableScheduleDate(
      state,
      action: PayloadAction<{
        scheduleId: string | null;
        packageId: string;
      }>,
    ) {
      const { scheduleId, packageId } = action.payload;
      retargetDraft(state, scheduleId);
      state.updatedDateSchedule.packageId = packageId;
      // Picking a different package drops any manual time the admin had set,
      // so the new package's own departure applies.
      state.updatedDateSchedule.startMinutes = undefined;
      state.updatedDateSchedule.endMinutes = undefined;
      state.isChangedUpdated = true;
    },
    /**
     * Set the departure or return for a schedule, as minutes from IST midnight.
     *
     * The payload used to be `{ time: string, eventType: "fromTime" | "toTime" }`
     * while the only dispatcher sent `{ field, minutes }` — a mismatch hidden by
     * an `as never` at the call site, so this wrote `undefined` to a key
     * literally named "undefined" and the admin's time never reached the store.
     */
    setUpdatableScheduleTime(
      state,
      action: PayloadAction<{
        scheduleId: string | null;
        field: "startMinutes" | "endMinutes";
        minutes: number | null;
      }>,
    ) {
      const {
        payload: { scheduleId, field, minutes },
      } = action;
      retargetDraft(state, scheduleId);
      // Retiming a saved row still has to carry its package, because saving
      // sends package and window together.
      if (!state.updatedDateSchedule.packageId) {
        const saved = scheduleId
          ? state.currentDateSchedule.find(
              (sailing) => sailing.id === scheduleId,
            )
          : undefined;
        if (saved?.packageId) {
          state.updatedDateSchedule.packageId = saved.packageId;
        }
      }
      state.updatedDateSchedule[field] = minutes;
      state.isChangedUpdated = true;
    },

    /**
     * The active draft has been written to the database; it holds nothing
     * unsaved any more.
     */
    setUpdatedDateSchedule(state) {
      state.isChangedUpdated = false;
    },
  },
});

export const {
  setDate,
  setPopOverDateToggle,
  setInitialOrganizedScheduleDates,
  setCurrentScheduleDate,
  setUpdatedDateSchedule,
  setUpdatableScheduleDate,
  setUpdatableScheduleTime,
  setSyncDatabaseUpdatesScheduleCreation,
  setSyncDatabaseDeleteSchedule,
  setSyncDatabaseUpdatesScheduleDeletion,
  setAllScheduleByDate,
  setScheduleForBooking,
} = scheduleSlice.actions;

export default scheduleSlice.reducer;
