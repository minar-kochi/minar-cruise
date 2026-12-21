"use client";

import { Button, type ButtonProps } from "@/components/ui/button";
import { useAppDispatch } from "@/hooks/adminStore/reducer";
import { formatDayKey, istToday, type IstDayKey } from "@/lib/datetime";
import { setIsModalOpen } from "@/lib/features/modal/modalSlice";
import { cn } from "@/lib/utils";
import { Loader2, Plus } from "lucide-react";
import { forwardRef, useCallback, useEffect, useState } from "react";
import { useScheduleDay } from "./useScheduleDay";

/**
 * Scrolling down hides the button, scrolling up brings it back: while the
 * operator reads down a list it stops covering the rows' status badges, and
 * the first flick back up (the natural "now let me act" gesture) returns it.
 *
 * Cheap on purpose: one passive listener, at most one read per frame, and
 * React only re-renders when the direction flips (setState with an unchanged
 * boolean is a no-op). The 8px dead zone keeps iOS rubber-banding and a
 * resting thumb from flickering it.
 */
function useHideOnScrollDown() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        const max = document.documentElement.scrollHeight - window.innerHeight;
        // Overscroll past either end is not a direction.
        if (y < 0 || y > max) return;
        const dy = y - last;
        if (Math.abs(dy) < 8) return;
        // Never hidden near the top: there is nothing under it to reveal yet.
        setHidden(dy > 0 && y > 64);
        last = y;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return hidden;
}

export type AddDepartureFabProps = ButtonProps & {
  /** Spinner in place of the plus while the day is being loaded. */
  pending?: boolean;
};

/**
 * The phone and tablet entry point for adding a departure: a 56px floating
 * button, bottom-right, above the iOS home indicator. Hidden from `lg`, where
 * the composer (Schedule) or the header button (All sailings) is on screen.
 *
 * It replaces a full-width red button that sat in the page flow above the
 * day's list: that pushed the timetable down a whole row, read as the page's
 * heading, and scrolled away with it. A fixed button stays under the thumb
 * wherever the operator is in the list.
 *
 * Presentational and ref-forwarding, so it can be a Radix trigger (`asChild`):
 * the Schedule screen passes it to PanelOrSheet, All sailings wires it to the
 * quick schedule sheet through `QuickAddDeparture`.
 *
 * Pages that show it keep `max-lg:pb-24` on their `AdminPage`, so the last
 * row can always be scrolled clear of it.
 */
export const AddDepartureFab = forwardRef<HTMLButtonElement, AddDepartureFabProps>(
  function AddDepartureFab(
    { pending = false, className, disabled, ...props },
    ref,
  ) {
    const hidden = useHideOnScrollDown();
    return (
      <Button
        ref={ref}
        type="button"
        aria-label="Add departure"
        title="Add departure"
        data-hidden={hidden || undefined}
        disabled={disabled || pending}
        aria-busy={pending || undefined}
        className={cn(
          "fixed z-30 size-14 rounded-xl p-0 shadow-lg lg:hidden",
          // 16px from the edges, plus the safe area (home indicator, notch
          // in landscape). Needs viewport-fit=cover to be non-zero.
          "bottom-[calc(1rem+env(safe-area-inset-bottom))] right-[calc(1rem+env(safe-area-inset-right))]",
          "transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]",
          // Slide below the fold rather than fade in place, so it reads as
          // "moved out of the way", not "gone". Keyboard focus brings it back.
          "data-[hidden]:pointer-events-none data-[hidden]:translate-y-[calc(100%+1rem+env(safe-area-inset-bottom))] data-[hidden]:opacity-0",
          "data-[hidden]:focus-visible:pointer-events-auto data-[hidden]:focus-visible:translate-y-0 data-[hidden]:focus-visible:opacity-100",
          "disabled:opacity-100",
          className,
        )}
        {...props}
      >
        {pending ? (
          <Loader2 className="size-5 animate-spin" aria-hidden />
        ) : (
          <Plus className="size-6" aria-hidden />
        )}
      </Button>
    );
  },
);

/**
 * Opens the quick schedule sheet (the sidebar's "Quick schedule",
 * `ScheduleBarWrapper`) on a given day, from any screen. That sheet already
 * has the date controls, the day's list and the one composer, so a screen that
 * wants "add a departure here" reuses it instead of growing a composer of its
 * own.
 *
 * The day is loaded BEFORE the sheet opens. Opened first, the sheet's own
 * list would see the previous day's rows under the new date with nothing in
 * flight on its loader, and show "Couldn't load this day" until the fetch
 * landed. A failed load still opens it: the sheet then offers its own retry.
 */
export function useQuickAddDeparture() {
  const dispatch = useAppDispatch();
  const { load } = useScheduleDay();
  const [opening, setOpening] = useState<IstDayKey | null>(null);

  const openOn = useCallback(
    async (day: IstDayKey = istToday()) => {
      if (opening) return;
      setOpening(day);
      try {
        await load(day);
      } finally {
        setOpening(null);
        dispatch(setIsModalOpen({ open: true }));
      }
    },
    [dispatch, load, opening],
  );

  return { openOn, opening };
}

/**
 * "Add departure" for a screen that is not the Schedule screen (All sailings):
 * the header button from `lg`, the floating button below it, both opening the
 * quick schedule sheet on today. Place it in `AdminPage` `actions`; the
 * floating button is fixed, so where it sits in the tree does not matter.
 */
export function QuickAddDeparture() {
  const { openOn, opening } = useQuickAddDeparture();
  const pending = opening !== null;
  return (
    <>
      <Button
        type="button"
        className="hidden gap-1.5 lg:inline-flex"
        disabled={pending}
        onClick={() => openOn()}
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Plus className="size-4" aria-hidden />
        )}
        Add departure
      </Button>
      <AddDepartureFab pending={pending} onClick={() => openOn()} />
    </>
  );
}

/**
 * The small "Add" beside a day in All sailings: opens the quick schedule sheet
 * on THAT day, so adding a second sunset cruise to the 12th is one tap, not
 * open sheet, step the date to the 12th, then add.
 */
export function AddOnDayButton({
  day,
  openOn,
  opening,
  variant,
}: {
  day: IstDayKey;
  openOn: (day: IstDayKey) => void;
  opening: IstDayKey | null;
  /** `heading`: text button in a card group's sticky heading. `row`: table icon button. */
  variant: "heading" | "row";
}) {
  const pending = opening === day;
  const label = `Add a departure on ${formatDayKey(day, "dateLongWeekday")}`;
  const icon = pending ? (
    <Loader2 className="size-4 animate-spin" aria-hidden />
  ) : (
    <Plus className="size-4" aria-hidden />
  );

  if (variant === "row") {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground hover:text-foreground"
        aria-label={label}
        title={label}
        disabled={opening !== null}
        onClick={() => openOn(day)}
      >
        {icon}
      </Button>
    );
  }

  return (
    // CardGroup's `action` slot: it fills the 44px heading edge to edge, so
    // the tap target is the whole height of the bar, not the 16px of its text.
    <button
      type="button"
      aria-label={label}
      disabled={opening !== null}
      onClick={() => openOn(day)}
      className="-mr-4 inline-flex min-h-11 items-center gap-1 px-4 font-medium text-brand transition-colors duration-150 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
    >
      {icon}
      Add
    </button>
  );
}
