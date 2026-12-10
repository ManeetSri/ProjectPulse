"use client";
/**
 * Short, read-only lists shown at a glance on Home and project pages. They are kept apart from the
 * screens they summarise, so showing them does not download those screens' forms.
 */
import { Flag, Inbox } from "lucide-react";
import Link from "next/link";
import { MILESTONE_STATUSES, optionOf, REQUEST_STATUSES, REQUEST_TYPES, TASK_PRIORITIES } from "@/lib/constants";
import { fmtDate, percent } from "@/lib/format";
import type { ClientMilestone, ClientRequest } from "@/lib/types";
import { NewRequestButton } from "../dialogs/request-dialog";
import { Card, Empty, Level, Progress, rowLink, Status } from "../ui";
import { useLookups } from "../workspace-context";

/** A short list for dashboards. */
export function RequestLines({ rows, empty }: { rows: ClientRequest[]; empty: string }) {
  const { ws, projectOf } = useLookups();
  if (!rows.length) return <Empty compact icon={Inbox} title={empty} action={<NewRequestButton small />} />;
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-hover">
          <div className="min-w-0"><Link href={`/w/${ws.workspace.id}/requests/${r.id}`} className="block truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{r.title}</Link>
            <p className="truncate text-xs text-faint">{optionOf(REQUEST_TYPES, r.type).label}{projectOf(r.project_id) && ` · ${projectOf(r.project_id)!.name}`} · {fmtDate(r.created_at, ws.profile.timezone)}</p></div>
          <Status options={REQUEST_STATUSES} value={r.status} />
        </li>
      ))}
    </ul>
  );
}

export function ClientTaskList({ rows }: { rows: { id: string; key: string; title: string; status: string; priority: string; due_date: string | null; sprint_name: string | null }[] }) {
  const { ws, flow } = useLookups();
  const f = flow();
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead><tr><th>Item</th><th>Status</th><th className="hidden md:table-cell">Priority</th><th className="hidden lg:table-cell">Sprint</th><th>Due</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id}>
              <td className="w-full min-w-40"><Link className={rowLink} href={`/w/${ws.workspace.id}/shared/${t.id}`}>{t.title}</Link><span className="block font-mono text-xs text-faint">{t.key}</span></td>
              <td><Status options={f.taskStatuses} value={t.status} /></td><td className="hidden md:table-cell"><Level options={TASK_PRIORITIES} value={t.priority} /></td>
              <td className="hidden whitespace-nowrap lg:table-cell">{t.sprint_name ?? "—"}</td><td className="whitespace-nowrap">{fmtDate(t.due_date)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What a client sees: shared milestones with progress, never the tasks. */
export function ClientMilestones({ rows, empty = "No milestones have been shared" }: { rows: (ClientMilestone & { project?: string })[]; empty?: string }) {
  if (!rows.length) return <Card title="Milestones" flush><Empty compact icon={Flag} title={empty} /></Card>;
  return (
    <Card title="Milestones" flush>
      <ul className="divide-y divide-line">{rows.map((m) => (
        <li key={m.id} className="px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{m.name}</span><span className="flex items-center gap-2"><Status options={MILESTONE_STATUSES} value={m.status} /><span className="text-xs text-muted">{m.due_date ? fmtDate(m.due_date) : "No date"}</span></span></div>
          {(m.project || m.description) && <p className="text-xs text-muted">{[m.project, m.description].filter(Boolean).join(" · ")}</p>}
          <Progress className="mt-1.5" value={percent(Number(m.done), Number(m.total))} label={`${m.name} progress`} />
        </li>
      ))}</ul>
    </Card>
  );
}
