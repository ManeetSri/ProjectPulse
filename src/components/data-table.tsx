"use client";
import clsx from "clsx";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, SearchX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { Empty, IconButton } from "./ui";

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Makes the column sortable. */
  sort?: (row: T) => string | number;
  /** Narrowest screen width at which the column is shown. */
  from?: "md" | "lg" | "xl" | "2xl";
  className?: string;
};

const FROM = { md: "hidden md:table-cell", lg: "hidden lg:table-cell", xl: "hidden xl:table-cell", "2xl": "hidden 2xl:table-cell" };

type Props<T> = {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  label: string;
  href?: (row: T) => string;
  initialSort?: { key: string; desc?: boolean };
  pageSize?: number;
  empty?: ReactNode;
  /** Layout used instead of the table on phones. */
  card?: (row: T) => ReactNode;
};

const compare = (a: string | number, b: string | number) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true }));

/** Sortable, paginated table over rows already loaded under the viewer's permissions. */
export function DataTable<T>({ rows, columns, rowKey, label, href, initialSort, pageSize = 25, empty, card }: Props<T>) {
  const router = useRouter();
  const [sort, setSort] = useState(initialSort);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    const pick = columns.find((c) => c.key === sort?.key)?.sort;
    if (!pick) return rows;
    return [...rows].sort((a, b) => compare(pick(a), pick(b)) * (sort?.desc ? -1 : 1));
  }, [rows, columns, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  // Filtering can shrink the list underneath the current page.
  useEffect(() => { if (page >= pages) setPage(pages - 1); }, [page, pages]);
  const at = Math.min(page, pages - 1);
  const shown = sorted.slice(at * pageSize, (at + 1) * pageSize);

  if (rows.length === 0) return <div className="card">{empty ?? <Empty icon={SearchX} title="Nothing matches" hint="Try clearing the search or some filters." />}</div>;

  const open = (e: MouseEvent, row: T) => {
    if (!href || (e.target as HTMLElement).closest("a,button,input,select,label,[role=menu],[popover]")) return;
    if (window.getSelection()?.toString()) return;
    if (e.metaKey || e.ctrlKey) window.open(href(row), "_blank", "noopener");
    else router.push(href(row));
  };

  return (
    <div className="card overflow-hidden">
      <div className={clsx("overflow-x-auto", card && "hidden sm:block")}>
        <table className="table" aria-label={label}>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th key={c.key} className={clsx(c.from && FROM[c.from], c.className)} aria-sort={active ? (sort?.desc ? "descending" : "ascending") : undefined}>
                    {c.sort ? (
                      <button type="button" className={clsx("group inline-flex items-center gap-1 hover:text-ink", active && "text-ink")} onClick={() => { setPage(0); setSort({ key: c.key, desc: active ? !sort?.desc : false }); }}>
                        {c.header}{active ? (sort?.desc ? <ArrowDown size={12} aria-hidden /> : <ArrowUp size={12} aria-hidden />) : <ChevronsUpDown size={12} aria-hidden className="opacity-40 group-hover:opacity-100" />}
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={rowKey(row)} data-href={href ? "" : undefined} onClick={(e) => open(e, row)}>
                {columns.map((c) => <td key={c.key} className={clsx(c.from && FROM[c.from], c.className)}>{c.cell(row)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {card && <ul className="divide-y divide-line sm:hidden" aria-label={label}>{shown.map((row) => <li key={rowKey(row)} className="px-3.5 py-3" onClick={(e) => open(e, row)}>{card(row)}</li>)}</ul>}
      <div className="flex items-center justify-between gap-3 border-t border-line bg-surface-2 px-3 py-1.5 text-xs text-muted">
        <span role="status">{sorted.length <= pageSize ? `${sorted.length} ${sorted.length === 1 ? "row" : "rows"}` : `${at * pageSize + 1}–${at * pageSize + shown.length} of ${sorted.length}`}</span>
        {pages > 1 && (
          <span className="flex items-center gap-1">
            <IconButton label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)}><ChevronLeft size={15} /></IconButton>
            <span className="tabular-nums">{at + 1} / {pages}</span>
            <IconButton label="Next page" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}><ChevronRight size={15} /></IconButton>
          </span>
        )}
      </div>
    </div>
  );
}
