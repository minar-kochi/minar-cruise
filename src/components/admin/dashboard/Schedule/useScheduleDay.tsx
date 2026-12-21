"use client";

import { trpc } from "@/app/_trpc/client";
import { useAppDispatch } from "@/hooks/adminStore/reducer";
import type { IstDayKey } from "@/lib/datetime";
import {
  setCurrentScheduleDate,
  setDate,
  setPopOverDateToggle,
} from "@/lib/features/schedule/ScheduleSlice";
import { convertScheduleDataDateToDateString } from "@/lib/helpers/organizedData";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import toast from "react-hot-toast";

export type ScheduleDayLoader = {
  /** Select `day` and load its sailings into the store. */
  load: (day: IstDayKey) => Promise<void>;
  /** A day is being fetched: the list on screen belongs to the previous day. */
  pending: boolean;
  /** The last load failed. The list on screen is not this day's. */
  error: string | null;
};

/**
 * Selecting a day: set it in the store, fetch its sailings, put them in the
 * store. The same three steps the date picker always did; they live here so
 * the prev/next/today buttons and the dashboard can take them too, and so the
 * day list can show a loading and an error state instead of the previous
 * day's sailings under the new date.
 *
 * Only the newest request may write its result: stepping through days quickly
 * must not let a slow earlier response overwrite a later day.
 */
function useScheduleDayLoader(): ScheduleDayLoader {
  const dispatch = useAppDispatch();
  const { fetch } = trpc.useUtils().admin.schedule.getSchedulesByDateOrNow;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(
    async (day: IstDayKey) => {
      const ticket = ++latest.current;
      dispatch(setPopOverDateToggle(false));
      setPending(true);
      setError(null);
      try {
        dispatch(setDate(day));
        const data = await fetch({ ScheduleDate: day });
        if (ticket !== latest.current) return;
        dispatch(
          setCurrentScheduleDate(
            (data ?? []).map(convertScheduleDataDateToDateString),
          ),
        );
      } catch (err) {
        if (ticket !== latest.current) return;
        console.log(err);
        const message =
          err instanceof Error && err.message
            ? err.message
            : "The server did not answer.";
        setError(message);
        toast.error("Couldn't load that day's sailings.");
      } finally {
        if (ticket === latest.current) {
          dispatch(setPopOverDateToggle(false));
          setPending(false);
        }
      }
    },
    [dispatch, fetch],
  );

  return useMemo(() => ({ load, pending, error }), [load, pending, error]);
}

const ScheduleDayContext = createContext<ScheduleDayLoader | null>(null);

/** Shares one loader between the date controls and the day list below them. */
export function ScheduleDayProvider({ children }: { children: ReactNode }) {
  const loader = useScheduleDayLoader();
  return (
    <ScheduleDayContext.Provider value={loader}>
      {children}
    </ScheduleDayContext.Provider>
  );
}

/**
 * The provider's loader when there is one (the schedule screen), otherwise a
 * private one (the date picker on the booking screens).
 */
export function useScheduleDay(): ScheduleDayLoader {
  const shared = useContext(ScheduleDayContext);
  const own = useScheduleDayLoader();
  return shared ?? own;
}
