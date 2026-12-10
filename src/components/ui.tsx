/** Presentational primitives. Safe in server and client components. */
import clsx from "clsx";
import { AlertOctagon, ArrowDown, ArrowUp, BookOpen, CheckSquare, Equal, Inbox, Layers, Wrench, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { optionOf, type Option, type Tone } from "@/lib/constants";
import { Avatar } from "./avatar";
import { ShowCurrent } from "./show-current";

export type Variant = "primary" | "secondary" | "ghost" | "danger";

export const buttonClass = (variant: Variant = "secondary", small = false) => clsx(
  "btn inline-flex items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50",
  small ? "h-8 px-3 text-xs" : "h-9 px-3.5 text-sm",
  variant === "primary" && "border-transparent bg-accent text-accent-fg shadow-card hover:bg-accent-hover",
  variant === "secondary" && "border-line-strong bg-surface text-ink hover:bg-hover",
  variant === "ghost" && "border-transparent text-muted hover:bg-hover hover:text-ink",
  variant === "danger" && "border-line-strong bg-surface text-danger hover:border-danger-line hover:bg-danger-soft",
);

export function Button({ variant, small, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  return <button type="button" {...props} className={clsx(buttonClass(variant, small), className)} />;
}

export const iconButtonClass = "btn-icon inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40";

/** An icon-only control. The label is announced to screen readers and shown on hover. */
export function IconButton({ label, className, children, danger, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; danger?: boolean }) {
  return <button type="button" aria-label={label} title={label} {...props} className={clsx(iconButtonClass, danger && "hover:!bg-danger-soft hover:!text-danger", className)}>{children}</button>;
}

const TONES: Record<Tone, string> = {
  neutral: "border-line bg-surface-2 text-muted",
  accent: "border-accent-line bg-accent-soft text-accent-text",
  info: "border-info-line bg-info-soft text-info",
  success: "border-success-line bg-success-soft text-success",
  warning: "border-warning-line bg-warning-soft text-warning",
  danger: "border-danger-line bg-danger-soft text-danger",
};
export const TONE_DOT: Record<Tone, string> = { neutral: "bg-faint", accent: "bg-accent", info: "bg-info", success: "bg-success", warning: "bg-warning", danger: "bg-danger" };

export function Badge({ tone = "neutral", children, dot, title }: { tone?: Tone; children: ReactNode; dot?: boolean; title?: string }) {
  return (
    <span title={title} className={clsx("inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap", TONES[tone])}>
      {dot && <span aria-hidden className={clsx("size-1.5 rounded-full", TONE_DOT[tone])} />}{children}
    </span>
  );
}

export function Status({ options, value }: { options: Option[]; value: string }) {
  const o = optionOf(options, value);
  return <Badge tone={o.tone} dot>{o.label}</Badge>;
}

const LEVEL: Record<string, LucideIcon> = { critical: AlertOctagon, high: ArrowUp, major: ArrowUp, medium: Equal, minor: Equal, low: ArrowDown, trivial: ArrowDown };
const LEVEL_TEXT: Record<Tone, string> = { neutral: "text-muted", accent: "text-accent-text", info: "text-info", success: "text-success", warning: "text-warning", danger: "text-danger" };

/** Priority or severity: an icon shape plus the word, so meaning never rests on colour. */
export function Level({ options, value, compact }: { options: Option[]; value: string; compact?: boolean }) {
  const o = optionOf(options, value);
  const Icon = LEVEL[value] ?? Equal;
  return (
    <span className={clsx("inline-flex items-center gap-1 text-xs whitespace-nowrap", LEVEL_TEXT[o.tone])} title={o.label}>
      <Icon size={13} aria-hidden /><span className={compact ? "sr-only" : undefined}>{o.label}</span>
    </span>
  );
}

const TYPE_ICON: Record<string, LucideIcon> = { task: CheckSquare, story: BookOpen, epic: Layers, chore: Wrench };

/** Task type as an icon shape plus its word. */
export function TypeTag({ options, value = "task", compact }: { options: Option[]; value?: string; compact?: boolean }) {
  const o = optionOf(options, value);
  const Icon = TYPE_ICON[value] ?? CheckSquare;
  return <span className={clsx("inline-flex items-center gap-1 text-xs whitespace-nowrap", LEVEL_TEXT[o.tone])} title={o.label}><Icon size={13} aria-hidden /><span className={compact ? "sr-only" : undefined}>{o.label}</span></span>;
}

export function Card({ title, description, actions, children, className, flush }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={clsx("card min-w-0", className)}>
      {(title || actions) && (
        <header className="flex min-h-13 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 pointer-coarse:-my-1.5">{actions}</div>}
        </header>
      )}
      <div className={flush ? "" : "p-4 sm:p-5"}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-64">
        <h1 className="text-title font-semibold break-words">{title}</h1>
        {description && <div className="mt-1 text-sm text-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ title, hint, action, icon: Icon = Inbox, compact }: { title: string; hint?: string; action?: ReactNode; icon?: LucideIcon; compact?: boolean }) {
  return (
    <div className={clsx("flex flex-col items-center px-4 text-center", compact ? "py-7" : "py-12")}>
      <span className="mb-3 flex size-10 items-center justify-center rounded-lg bg-accent-soft text-accent-text"><Icon size={19} aria-hidden /></span>
      <p className="text-sm font-semibold">{title}</p>
      {hint && <p className="mt-1 max-w-md text-sm text-muted">{hint}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export type Metric = { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: "danger" | "warning"; icon?: LucideIcon };

const COLUMNS: Record<number, string> = {
  1: "sm:grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4", 5: "sm:grid-cols-3 lg:grid-cols-5",
  6: "sm:grid-cols-3 2xl:grid-cols-6", 7: "sm:grid-cols-4 2xl:grid-cols-7", 8: "sm:grid-cols-4", 10: "sm:grid-cols-3 lg:grid-cols-5",
};
// Neighbouring shadows meet in the 1px gap, so dividers appear only between filled cells.
const CELL = "flex h-full min-w-0 flex-col bg-surface px-3 py-3 shadow-[0_0_0_1px_var(--border)] sm:px-4 sm:py-3.5";

/** A compact strip of figures inside one bordered panel. */
export function Metrics({ items, className }: { items: Metric[]; className?: string }) {
  return (
    <ul className={clsx("grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-surface shadow-card", COLUMNS[items.length] ?? "sm:grid-cols-4", className)}>
      {items.map((m) => {
        const body = (
          <>
            <span className="flex items-center gap-1.5 text-xs text-muted">{m.icon && <m.icon size={14} className="shrink-0" aria-hidden />}<span className="min-w-0 break-words">{m.label}</span></span>
            <span className={clsx("mt-1 truncate text-xl font-semibold tabular-nums sm:mt-1.5 sm:text-2xl", m.tone === "danger" && "text-danger", m.tone === "warning" && "text-warning")}>{m.value}</span>
            {m.hint && <span className="line-clamp-2 text-xs text-faint">{m.hint}</span>}
          </>
        );
        return <li key={m.label} className="min-w-0">{m.href ? <Link href={m.href} className={clsx(CELL, "transition-colors hover:bg-hover")}>{body}</Link> : <div className={CELL}>{body}</div>}</li>;
      })}
    </ul>
  );
}

export function Progress({ value, label, className }: { value: number | null; label?: string; className?: string }) {
  return (
    <div className={clsx("flex items-center gap-2", className)}>
      <div className="h-2 min-w-14 flex-1 overflow-hidden rounded-full bg-selected" role="progressbar" aria-valuenow={value ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? "Progress"}>
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${value ?? 0}%` }} />
      </div>
      <span className="w-9 text-right text-xs tabular-nums text-muted">{value === null ? "—" : `${value}%`}</span>
    </div>
  );
}

/** Magnitude per named category: one hue, every bar labelled with its name and count. */
export function BarList({ items, empty = "No data yet", total: given }: { items: { label: string; count: number; href?: string; tone?: Tone }[]; empty?: string; total?: number }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  const total = given ?? items.reduce((n, i) => n + i.count, 0);
  if (total === 0) return <Empty title={empty} compact />;
  return (
    <ul className="space-y-1.5">
      {items.map((i) => {
        const row = (
          <>
            <span className="flex w-28 shrink-0 items-center gap-1.5 truncate text-xs">{i.tone && <span aria-hidden className={clsx("size-1.5 shrink-0 rounded-full", TONE_DOT[i.tone])} />}<span className="truncate">{i.label}</span></span>
            <span className="h-2 flex-1 overflow-hidden rounded-sm bg-surface-2"><span className="block h-full rounded-r-sm bg-[var(--series-1)]" style={{ width: `${(i.count / max) * 100}%` }} /></span>
            <span className="w-7 text-right text-xs tabular-nums">{i.count}</span>
            <span className="w-9 text-right text-xs tabular-nums text-faint">{Math.round((i.count / total) * 100)}%</span>
          </>
        );
        return <li key={i.label}>{i.href ? <Link href={i.href} className="-mx-1.5 flex items-center gap-2 rounded px-1.5 py-0.5 hover:bg-hover pointer-coarse:min-h-11">{row}</Link> : <span className="flex items-center gap-2 py-0.5">{row}</span>}</li>;
      })}
    </ul>
  );
}

export { Avatar };

export function AvatarGroup({ names, max = 4, size = 22, empty = "—" }: { names: string[]; max?: number; size?: number; empty?: string }) {
  if (!names.length) return <span className="text-xs text-faint">{empty}</span>;
  return (
    <span className="inline-flex items-center" title={names.join(", ")}>
      {names.slice(0, max).map((n, i) => <Avatar key={`${n}-${i}`} name={n} size={size} className={clsx("ring-2 ring-surface", i && "-ml-1.5")} />)}
      {names.length > max && <span className="ml-1 text-xs text-muted">+{names.length - max}</span>}
      <span className="sr-only">{names.join(", ")}</span>
    </span>
  );
}

export function Person({ name, empty = "Unassigned" }: { name: string | null | undefined; empty?: string }) {
  if (!name) return <span className="text-xs text-faint">{empty}</span>;
  return <span className="inline-flex max-w-full items-center gap-1.5"><Avatar name={name} size={20} /><span className="truncate">{name}</span></span>;
}

/** Tabs backed by the URL, so views are linkable and work without client state. */
export function Tabs({ items, active, label = "Views" }: { items: { key: string; label: string; href: string; count?: number }[]; active: string; label?: string }) {
  return (
    <nav className="tab-row relative mb-5 flex gap-0.5 overflow-x-auto border-b border-line" aria-label={label}>
      {items.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined} scroll={false}
          className={clsx("-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-sm whitespace-nowrap transition-colors pointer-coarse:min-h-11",
            t.key === active ? "border-accent font-medium text-ink" : "border-transparent text-muted hover:border-line-strong hover:text-ink")}>
          {t.label}{t.count !== undefined && <span className="rounded-md border border-line bg-surface-2 px-1 text-xs text-muted tabular-nums">{t.count}</span>}
        </Link>
      ))}
      <ShowCurrent of={active} />
    </nav>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warning" | "danger" | "success"; children: ReactNode }) {
  return <div className={clsx("rounded-lg border px-4 py-2.5 text-sm", TONES[tone])} role={tone === "danger" ? "alert" : "status"}>{children}</div>;
}

/** One property in a details panel. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 py-1.5 text-sm">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export const textLink = "text-sm font-medium text-accent-text hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";
export const rowLink = "font-medium text-ink hover:text-accent-text hover:underline pointer-coarse:inline-block pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3";
