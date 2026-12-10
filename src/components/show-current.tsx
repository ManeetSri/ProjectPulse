"use client";
import { useEffect, useRef } from "react";

/** Keeps the open tab in sight when a row of tabs is wider than the screen. Sits inside the row. */
export function ShowCurrent({ of }: { of: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = ref.current?.parentElement, current = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !current) return;
    const start = current.offsetLeft, end = start + current.offsetWidth;
    // Only the row moves; scrollIntoView would also move the page.
    if (start < row.scrollLeft || end > row.scrollLeft + row.clientWidth - 24) row.scrollLeft = Math.max(0, start - 24);
  }, [of]);
  return <span ref={ref} hidden />;
}
