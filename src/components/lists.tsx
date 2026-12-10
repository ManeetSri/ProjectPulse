/** Server-rendered list blocks shared by dashboards and project pages. */
import clsx from "clsx";
import { ArrowRight, Bug as BugIcon, ChevronRight, ExternalLink, FolderKanban, Video } from "lucide-react";
import Link from "next/link";
import { BUG_STATUSES, CLIENT_BUG_LABELS, MEETING_STATUSES, MEETING_TYPES, SEVERITIES, optionOf } from "@/lib/constants";
import { dateKey, fmtDate, fmtTime } from "@/lib/format";
import type { Attention } from "@/lib/attention";
import type { Health } from "@/lib/home";
import type { Bug, Meeting, Sprint } from "@/lib/types";
import { Avatar, AvatarGroup, Badge, buttonClass, Empty, Level, Progress, Status } from "./ui";

export function BugLines({ bugs, base, empty = "No bugs here", names, projects, forClient }: {
  bugs: Bug[]; base: string; empty?: string; names?: Record<string, string>; projects?: Record<string, string>; forClient?: boolean;
}) {
  const statuses = forClient ? BUG_STATUSES.map((o) => ({ ...o, label: CLIENT_BUG_LABELS[o.value] ?? o.label })) : BUG_STATUSES;
  if (!bugs.length) return <Empty compact icon={BugIcon} title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {bugs.map((b) => (
        <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-hover">
          <div className="min-w-0 flex-1 basis-48">
            <Link href={`${base}/bugs/${b.id}`} className="block truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{b.title}</Link>
            <p className="truncate text-xs text-faint"><span className="font-mono">{b.key}</span>{projects?.[b.project_id] && ` · ${projects[b.project_id]}`}</p>
          </div>
          <Level options={SEVERITIES} value={b.severity} />
          <Status options={statuses} value={b.status} />
          {names && (b.assignee_id && names[b.assignee_id] ? <Avatar name={names[b.assignee_id]} size={20} /> : <span className="w-5 text-center text-xs text-faint" title="Unassigned">—</span>)}
        </li>
      ))}
    </ul>
  );
}

export function MeetingLines({ meetings, base, zone, empty = "No upcoming meetings", projects, people }: {
  meetings: Meeting[]; base: string; zone: string; empty?: string; projects?: Record<string, string>; people?: Record<string, string[]>;
}) {
  if (!meetings.length) return <Empty compact icon={Video} title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {meetings.map((m) => {
        const day = dateKey(m.starts_at, zone);
        return (
          <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-hover">
            <span aria-hidden className="flex w-10 shrink-0 flex-col items-center rounded-md border border-line bg-surface-2 py-1 leading-none">
              <span className="text-xs text-faint uppercase">{fmtDate(day).split(" ")[1]}</span><span className="mt-0.5 text-sm font-semibold">{Number(day.slice(8))}</span>
            </span>
            <div className="min-w-0 flex-1 basis-40">
              <Link href={`${base}/meetings/${m.id}`} className="block truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{m.title}</Link>
              <p className="truncate text-xs text-faint">
                <span className="sr-only">{fmtDate(day)} </span>{fmtTime(m.starts_at, zone)}–{fmtTime(m.ends_at, zone)} · {optionOf(MEETING_TYPES, m.meeting_type).label}
                {projects && ` · ${(m.project_id && projects[m.project_id]) || "Workspace"}`}
              </p>
            </div>
            {people?.[m.id] && <AvatarGroup names={people[m.id]} max={3} size={20} />}
            {m.status !== "scheduled" ? <Status options={MEETING_STATUSES} value={m.status} />
              : m.meeting_url && <a href={m.meeting_url} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", true)}>Join<ExternalLink size={11} aria-hidden /></a>}
          </li>
        );
      })}
    </ul>
  );
}

export type SprintSummary = Pick<Sprint, "id" | "name" | "status" | "start_date" | "end_date" | "project_id"> & { total: number; done: number; /** Every project of a shared sprint. */ project_ids?: string[] };

export function SprintLines({ sprints, base, projects, linkProject, empty = "No active sprint" }: {
  sprints: SprintSummary[]; base: string; projects: Record<string, string>; linkProject?: boolean; empty?: string;
}) {
  if (!sprints.length) return <Empty compact title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {sprints.map((s) => (
        <li key={s.id} className="px-4 py-3">
          <div className="flex items-baseline justify-between gap-2">
            <Link href={linkProject ? `${base}/projects/${s.project_id}` : `${base}/sprints/${s.id}`} className="truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{s.name}</Link>
            <span className="max-w-1/2 shrink-0 truncate text-xs text-faint">{(s.project_ids ?? [s.project_id]).map((id) => projects[id]).join(", ")}</span>
          </div>
          <p className="text-xs text-faint">{s.start_date ? `${fmtDate(s.start_date)} – ${fmtDate(s.end_date)}` : `Ends ${fmtDate(s.end_date)}`}</p>
          <Progress className="mt-1.5" value={s.total ? Math.round((s.done / s.total) * 100) : null} label={`${s.name} progress`} />
          <p className="mt-1 text-xs text-muted">{s.total} tasks · {s.done} completed · {s.total - s.done} remaining</p>
        </li>
      ))}
    </ul>
  );
}

/** The single most pressing thing, said large, with the way to it. */
export function NextStep({ item, calm }: { item?: Attention; /** Said when nothing is waiting. */ calm: string }) {
  return (
    <section aria-label="Next step" className={clsx("mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-4", item?.urgent ? "border-warning-line bg-warning-soft/40" : "border-line bg-surface")}>
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-xs font-semibold text-muted">{item ? "Next step" : "All caught up"}</p>
        <p className="text-base font-medium break-words">{item ? item.text : calm}</p>
      </div>
      {item && <Link href={item.href} className={buttonClass("primary")}>{item.action}<ArrowRight size={14} aria-hidden /></Link>}
    </section>
  );
}

export function AttentionList({ items }: { items: Attention[] }) {
  if (!items.length) return null;
  return (
    <section className="card mb-4 min-w-0" aria-labelledby="attention">
      <h2 id="attention" className="border-b border-line px-4 py-3 text-sm font-semibold">Also needs your attention</h2>
      <ul className="divide-y divide-line">
        {items.map((a) => (
          <li key={a.key}>
            <Link href={a.href} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-hover">
              <span aria-hidden className={clsx("size-2 shrink-0 rounded-full", a.urgent ? "bg-warning" : "bg-line-strong")} />
              <span className="min-w-0 flex-1 break-words">{a.text}</span>
              <ChevronRight size={14} className="shrink-0 text-faint" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ProjectProgress({ rows, base, empty }: { rows: { id: string; name: string; done: number; total: number; due: string | null; health?: Health }[]; base: string; empty: string }) {
  if (!rows.length) return <Empty compact icon={FolderKanban} title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {rows.map((p) => (
        <li key={p.id} className="px-4 py-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <Link href={`${base}/projects/${p.id}`} className="truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{p.name}</Link>
            {p.due && <span className="shrink-0 text-xs text-faint">Due {fmtDate(p.due)}</span>}
          </div>
          <Progress className="mt-1" value={p.total ? Math.round((p.done / p.total) * 100) : null} label={`${p.name} progress`} />
          <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted"><span>{p.total ? `${p.done} of ${p.total} done` : "Nothing to measure yet"}</span>{p.health && <Badge tone={p.health.tone}>{p.health.label}</Badge>}</p>
        </li>
      ))}
    </ul>
  );
}

/** A few named numbers, each leading to the list behind it. */
export function CountLines({ rows }: { rows: { label: string; value: number; href?: string; tone?: "danger" | "warning"; note?: string }[] }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => {
        const body = (
          <>
            <span className="min-w-0 flex-1"><span className="block text-sm">{r.label}</span>{r.note && <span className="block text-xs text-faint">{r.note}</span>}</span>
            <span className={clsx("text-base font-semibold tabular-nums", r.value > 0 && r.tone === "danger" && "text-danger", r.value > 0 && r.tone === "warning" && "text-warning")}>{r.value}</span>
          </>
        );
        return <li key={r.label}>{r.href ? <Link href={r.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-hover pointer-coarse:min-h-11">{body}<ChevronRight size={14} className="shrink-0 text-faint" aria-hidden /></Link> : <div className="flex items-center gap-3 px-4 py-2.5">{body}</div>}</li>;
      })}
    </ul>
  );
}

/** Short rows of a title and a line about it, for things that have no list of their own on Home. */
export function SimpleLines({ rows, empty }: { rows: { id: string; title: string; meta: string; href: string; badge?: { label: string; tone: Health["tone"] } }[]; empty: string }) {
  if (!rows.length) return <Empty compact title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-hover">
          <div className="min-w-0">
            <Link href={r.href} className="block truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{r.title}</Link>
            <p className="truncate text-xs text-faint">{r.meta}</p>
          </div>
          {r.badge && <Badge tone={r.badge.tone}>{r.badge.label}</Badge>}
        </li>
      ))}
    </ul>
  );
}
