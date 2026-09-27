// import { TgetPackageScheduleDatas } from "@/db/data/dto/package";
import { TGetPackageSearchItems } from "@/db/data/dto/package";
import { TExcludedOrganizedPackageData } from "@/Types/packages/package";
import {
  ScheduleGrouped,
  TSchedulesData,
} from "@/Types/Schedule/ScheduleSelect";
import { dayKeyOfDateColumn, type IstDayKey } from "@/lib/datetime";
import { $Enums } from "@prisma/client";
import { createSlice, PayloadAction } from "@reduxjs/toolkit";

// export type TOrganizedPackage = Exclude<TgetPackageScheduleDatas, null>;

type TScheduleQueryData = {
  schedules: TSchedulesData[];
  nextCursor?: string | undefined;
}[];

type TScheduleResults = Record<string, TSchedulesData[]>;

export type TPackageState = {
  packages: TGetPackageSearchItems | null;
  selectedPackages: TGetPackageSearchItems;
  date: IstDayKey | null;
  /**
   * The sailing the customer chose on `date`, when they chose one. A day can
   * hold several sailings of one package, and a date alone always resolved to
   * the earliest. Advisory only: `pickSelectedSailing` honours it only while it
   * names a sailing on `date`, so a leftover id can never follow the customer
   * to another day.
   */
  scheduleId: string | null;
  resultedSchedules: ScheduleGrouped;
};

const packageClientSlice = createSlice({
  name: "package",
  initialState: {
    date: null,
    scheduleId: null,
    packages: null,
    selectedPackages: [],
    resultedSchedules: {},
  } as TPackageState,
  reducers: {
    /**
     * A date with no particular sailing: clears the chosen one, so the day's
     * first sailing is assumed until the customer picks another. Every caller
     * that only knows a date (the search bar's month picker, a bare
     * `?selectedDate=`) wants exactly that.
     */
    setDate(state, action: PayloadAction<IstDayKey>) {
      state.date = action.payload;
      state.scheduleId = null;
    },
    /** A date AND the sailing on it — the time picker and the sailing chips. */
    setSailing(
      state,
      action: PayloadAction<{ day: IstDayKey; scheduleId: string | null }>,
    ) {
      state.date = action.payload.day;
      state.scheduleId = action.payload.scheduleId;
    },
    setInitialSelectedPackage(
      state,
      action: PayloadAction<TGetPackageSearchItems>,
    ) {
      const filterdPackage = action.payload.filter(
        (item) =>
          item.packageCategory !== "EXCLUSIVE",
      );
      state.selectedPackages = filterdPackage;
    },
    setSearchPackages(
      state,
      action: PayloadAction<TGetPackageSearchItems | null>,
    ) {
      state.packages = action.payload;
    },
    setSelectedPackage(
      state,
      action: PayloadAction<TGetPackageSearchItems[number]>,
    ) {
      const index = state.selectedPackages?.findIndex(
        (fv) => fv.id === action.payload.id,
      );
      if (index === -1) {
        state.selectedPackages?.push(action.payload);
      } else {
        state.selectedPackages = state?.selectedPackages?.filter(
          (fv) => fv.id !== action.payload.id,
        );
      }
    },
    clearPackageSearch(state) {
      state.date = null;
      state.scheduleId = null;
      state.selectedPackages = [];
    },
    setSearchedPackages: {
      reducer(state, action: PayloadAction<{ data: ScheduleGrouped }>) {
        state.resultedSchedules = action.payload.data;
      },
      prepare(data: TScheduleQueryData | undefined) {
        let organizedSchedules = data?.flatMap((item) => item.schedules) ?? [];
        const seen = new Set<string>();
        const uniqueSchedules = organizedSchedules.filter((schedule) => {
          const key = `${schedule.day}-${schedule.id}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        const groupedSchedules = uniqueSchedules.reduce((acc, schedule) => {
          // `TSchedulesData.day` is a Prisma @db.Date, i.e. UTC midnight — read
          // its UTC fields. The old `new Date(day).toISOString().split("T")[0]`
          // happened to agree only because it also read UTC.
          const dateKey = dayKeyOfDateColumn(schedule.day);
          (acc[dateKey] = acc[dateKey] || []).push(schedule);
          return acc;
        }, {} as ScheduleGrouped);

        return { payload: { data: groupedSchedules } };
      },
    },
  },
});

export const {
  setSearchPackages,
  setSelectedPackage,
  setInitialSelectedPackage,
  setDate,
  setSailing,
  setSearchedPackages,
  clearPackageSearch,
} = packageClientSlice.actions;

export default packageClientSlice.reducer;

// const groupedSchedules = items.reduce((acc, schedule) => {
//   const dateKey = schedule.day.toISOString().split("T")[0];
//   (acc[dateKey] = acc[dateKey] || []).push(schedule);
//   return acc;
// }, {} as ScheduleGrouped);
