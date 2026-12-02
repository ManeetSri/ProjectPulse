import clsx from "clsx";
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { optionOf, type Option, type Tone } from "@/lib/constants";
import { initials } from "@/lib/format";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export const buttonClass = (variant: Variant = "secondary", small = false) => clsx(
  "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
  small ? "px-2.5 py-1 text-xs" : "px-3.5 py-2 text-sm",
  variant === "primary" && "bg-accent text-white hover:bg-accent-hover",
  variant === "secondary" && "border border-line bg-surface hover:bg-surface-2",
  variant === "ghost" && "text-muted hover:bg-surface-2 hover:text-ink",
  variant === "danger" && "border border-line bg-surface text-danger hover:bg-danger-soft",
);

export function Button({ variant, small, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  return <button type="button" {...props} className={clsx(buttonClass(variant, small), className)} />;
}

const TONES: Record<Tone, string> = {
  neutral: "bg-surface-2 text-muted",
  accent: "bg-accent-soft text-accent-text",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={clsx("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>;
}

export function Status({ options, value }: { options: Option[]; value: string }) {
  const o = optionOf(options, value);
  return <Badge tone={o.tone}>{o.label}</Badge>;
}

export function Card({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={clsx("card", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          {actions}
        </header>
      )}
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight break-words">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-md text-sm text-muted">{hint}</p>}
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, href, tone }: { label: string; value: ReactNode; hint?: string; href?: string; tone?: "danger" | "warning" }) {
  const body = (
    <div className="card h-full p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={clsx("mt-1 text-2xl font-semibold tabular-nums", tone === "danger" && "text-danger", tone === "warning" && "text-warning")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
  return href ? <Link href={href} className="block rounded-xl hover:opacity-90">{body}</Link> : body;
}

export function Progress({ value, label }: { value: number | null; label?: string }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={value ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? "Progress"}>
        <div className="h-full rounded-full bg-accent" style={{ width: `${value ?? 0}%` }} />
      </div>
      <span className="w-10 text-right text-xs tabular-nums text-muted">{value === null ? "—" : `${value}%`}</span>
    </div>
  );
}

const AVATAR = ["bg-accent-soft text-accent-text", "bg-info-soft text-info", "bg-success-soft text-success", "bg-warning-soft text-warning"];
export function Avatar({ name, size = 26 }: { name: string; size?: number }) {
  const hash = [...name].reduce((n, c) => n + c.charCodeAt(0), 0);
  return (
    <span className={clsx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", AVATAR[hash % AVATAR.length])}
      style={{ width: size, height: size, fontSize: size * 0.38 }} title={name} aria-hidden>
      {initials(name)}
    </span>
  );
}

export function Person({ name }: { name: string | null | undefined }) {
  if (!name) return <span className="text-sm text-muted">Unassigned</span>;
  return <span className="inline-flex items-center gap-1.5 text-sm"><Avatar name={name} size={22} /><span className="truncate">{name}</span></span>;
}

/** Tabs backed by the URL, so views are linkable and work without client state. */
export function Tabs({ items, active }: { items: { key: string; label: string; href: string; count?: number }[]; active: string }) {
  return (
    <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-line" aria-label="Views">
      {items.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === active ? "page" : undefined} scroll={false}
          className={clsx("-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap",
            t.key === active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink")}>
          {t.label}{t.count !== undefined && <span className="ml-1.5 rounded bg-surface-2 px-1.5 text-xs">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warning" | "danger" | "success"; children: ReactNode }) {
  return <div className={clsx("rounded-lg px-3.5 py-2.5 text-sm", TONES[tone])} role="status">{children}</div>;
}
