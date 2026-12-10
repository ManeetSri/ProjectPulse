"use client";
import clsx from "clsx";
import { ListFilter, Search, X, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Popover } from "./menu";
import { buttonClass } from "./ui";

export type Choice = { value: string; label: string };

export function SearchInput({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <span className={clsx("relative block w-full sm:w-64", className)}>
      <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
      <input type="search" aria-label={placeholder} placeholder={placeholder} className="control !pr-7 !pl-8 [&::-webkit-search-cancel-button]:hidden" value={value} onChange={(e) => onChange(e.target.value)} />
      {value && <button type="button" aria-label="Clear search" className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink" onClick={() => onChange("")}><X size={13} /></button>}
    </span>
  );
}

export function Select({ label, value, onChange, options, all, className }: { label: string; value: string; onChange: (v: string) => void; options: Choice[]; all?: string | null; className?: string }) {
  return (
    <select aria-label={label} className={clsx("control !w-auto max-w-56", value && all !== null && "!border-accent", className)} value={value} onChange={(e) => onChange(e.target.value)}>
      {all !== null && <option value="">{all ?? `${label}: all`}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export type FilterDef =
  | { key: string; label: string; type?: "select"; options: Choice[] }
  | { key: string; label: string; type: "date" };

/** Secondary filters tucked behind one button, with a count of those in use. */
export function Filters({ defs, values, onChange }: { defs: FilterDef[]; values: Record<string, string>; onChange: (key: string, value: string) => void }) {
  const active = defs.filter((d) => values[d.key]).length;
  return (
    <Popover label={active ? `Filters, ${active} active` : "Filters"} width={300} align="start" triggerClass={clsx(buttonClass(), active && "!border-accent")}
      trigger={<><ListFilter size={14} aria-hidden />Filter{active > 0 && <span className="rounded bg-accent px-1.5 text-xs leading-4 text-accent-fg">{active}</span>}</>}>
      {() => (
        <div className="space-y-2.5 p-3">
          {defs.map((d, i) => (
            <label key={d.key} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 text-xs text-muted">{d.label}
              {d.type === "date"
                ? <input type="date" className="control" data-autofocus={i === 0 || undefined} value={values[d.key] ?? ""} onChange={(e) => onChange(d.key, e.target.value)} />
                : <select className="control" data-autofocus={i === 0 || undefined} value={values[d.key] ?? ""} onChange={(e) => onChange(d.key, e.target.value)}>
                    <option value="">All</option>{d.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>}
            </label>
          ))}
          <div className="border-t border-line pt-2 text-right"><button type="button" className="text-xs font-medium text-accent-text hover:underline disabled:opacity-40" disabled={!active} onClick={() => defs.forEach((d) => onChange(d.key, ""))}>Clear filters</button></div>
        </div>
      )}
    </Popover>
  );
}

/** Removable summary of the filters in use, so hidden filters are never a surprise. */
export function ActiveFilters({ defs, values, onChange }: { defs: FilterDef[]; values: Record<string, string>; onChange: (key: string, value: string) => void }) {
  const used = defs.filter((d) => values[d.key]);
  if (!used.length) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5">
      {used.map((d) => (
        <button key={d.key} type="button" onClick={() => onChange(d.key, "")} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 py-1 pr-2 pl-2.5 text-xs hover:bg-hover pointer-coarse:min-h-11" aria-label={`Remove ${d.label} filter`}>
          <span className="text-muted">{d.label}:</span> {d.type === "date" ? values[d.key] : d.options.find((o) => o.value === values[d.key])?.label ?? values[d.key]}<X size={12} aria-hidden />
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: LucideIcon; count?: number }[] }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-md border border-line-strong bg-surface p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} title={o.label} onClick={() => onChange(o.value)}
          className={clsx("btn inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs whitespace-nowrap pointer-coarse:min-w-11 pointer-coarse:justify-center", value === o.value ? "bg-selected font-medium text-ink" : "text-muted hover:text-ink")}>
          {o.icon && <o.icon size={14} aria-hidden />}<span className={o.icon ? "sr-only sm:not-sr-only" : undefined}>{o.label}</span>
          {o.count !== undefined && <span className="tabular-nums text-muted">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Toolbar({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {children}
      {end && <div className="ml-auto flex flex-wrap items-center gap-2">{end}</div>}
    </div>
  );
}
