"use client";

import { useVirtualizer, useWindowVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Draw only the rows on screen, for DataTable lists that page with "Load more".
 *
 * Without it every loaded row stays in the DOM, so a list paged through a few
 * hundred times gets slow to scroll and to update. With it the DOM holds the
 * visible rows plus a few either side, however much has been loaded.
 *
 * Two layouts, because they scroll differently:
 *   - table (md and up): rows scroll inside DataTable's bounded frame, so that
 *     element (`scrollRef`) is the scroller;
 *   - cards (phones): cards scroll with the page, so the window is, offset by
 *     where the card list starts (`cardsRef`).
 * Only the active one is enabled. Both measure each row's real height after it
 * renders (rows here are 2-5 lines), so `estimate` only has to be close.
 *
 * Render `items` between a top and bottom spacer (`padTop` / `padBottom`), and
 * give each row `ref={measure}` and `data-index`/`index` of its position.
 *
 * Also loads the next page by itself when the last few rows come into view;
 * the "Load more" button stays as the fallback.
 */
export function useVirtualRows({
  count,
  isPhone,
  estimate,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
}: {
  count: number;
  isPhone: boolean;
  estimate: number;
  hasNextPage: boolean | undefined;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const cardsRef = useRef<HTMLUListElement>(null);
  const [cardsTop, setCardsTop] = useState(0);

  // Where the card list starts on the page, for the window virtualiser.
  useLayoutEffect(() => {
    if (!isPhone || !cardsRef.current) return;
    const el = cardsRef.current;
    const update = () => setCardsTop(el.getBoundingClientRect().top + window.scrollY);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    return () => ro.disconnect();
  }, [isPhone]);

  const inFrame = useVirtualizer({
    count,
    enabled: !isPhone,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimate,
    overscan: 8,
  });
  const inPage = useWindowVirtualizer({
    count,
    enabled: isPhone,
    estimateSize: () => estimate,
    overscan: 6,
    scrollMargin: cardsTop,
  });

  const v = isPhone ? inPage : inFrame;
  const items = v.getVirtualItems();
  const margin = isPhone ? cardsTop : 0;
  const padTop = items.length ? items[0].start - margin : 0;
  const padBottom = items.length ? v.getTotalSize() - (items[items.length - 1].end - margin) : 0;

  const last = items.length ? items[items.length - 1].index : -1;
  useEffect(() => {
    if (last >= count - 5 && count > 0 && hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [last, count, hasNextPage, isFetchingNextPage, fetchNextPage]);

  return {
    scrollRef,
    cardsRef,
    items,
    padTop: Math.max(0, padTop),
    padBottom: Math.max(0, padBottom),
    measure: v.measureElement,
  };
}
