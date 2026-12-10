"use client";
import type { RefObject } from "react";

/** A board is wider than a phone, so its columns can be reached by name. */
export function BoardJump({ board, columns }: { board: RefObject<HTMLDivElement | null>; columns: { value: string; label: string; count: number }[] }) {
  const to = (value: string) => {
    const row = board.current, column = row?.querySelector<HTMLElement>(`[data-column="${value}"]`);
    if (row && column) row.scrollTo({ left: column.offsetLeft });
  };
  return (
    <div role="group" aria-label="Jump to a column" className="tab-row flex gap-1.5 overflow-x-auto pb-1 md:hidden">
      {columns.map((c) => (
        <button key={c.value} type="button" onClick={() => to(c.value)} className="btn inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs text-muted">
          {c.label}<span className="text-faint tabular-nums">{c.count}</span>
        </button>
      ))}
    </div>
  );
}
