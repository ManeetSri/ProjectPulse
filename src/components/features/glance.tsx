"use client";
/**
 * Short, read-only lists shown at a glance on Home and project pages. They are kept apart from the
 * screens they summarise, so showing them does not download those screens' forms.
 */
import { Flag, Inbox } from "lucide-react";
import Link from "next/link";
import { MILESTONE_STATUSES, optionOf, REQUEST_STATUSES, REQUEST_TYPES } from "@/lib/constants";
import { fmtDate, percent } from "@/lib/format";
import type { ClientMilestone, ClientRequest } from "@/lib/types";
import { NewRequestButton } from "../dialogs/request-dialog";
import { Card, Empty, Level, Progress, Status } from "../ui";
import { useLookups } from "../workspace-context";
import { Kanban } from "../kanban";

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

type Shared = { id: string; key: string; title: string; status: string; priority: string; due_date: string | null; sprint_name: string | null };

/** Work shared with a client, by stage. They follow it; the team moves it. */
export function SharedBoard({ rows, projectId }: { rows: Shared[]; projectId: string }) {
  const { ws, flow } = useLookups();
  const f = flow(projectId);
  const stages = f.taskStatuses.filter((s) => f.boardStatuses.some((b) => b.value === s.value) || rows.some((t) => t.status === s.value));
  return (
    <Kanban id="shared-board" label="Shared work by stage" items={rows} keyOf={(t) => t.id} columnOf={(t) => t.status} nameOf={(t) => t.key}
      columns={stages.map((s) => ({ id: s.value, label: s.label, tone: s.tone }))} sort={(a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")}
      card={(t) => (
        <>
          <p className="font-mono text-xs text-faint">{t.key}</p>
          <Link href={`/w/${ws.workspace.id}/shared/${t.id}`} className="mt-1 block text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3">{t.title}</Link>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><Level options={f.taskPriorities} value={t.priority} />{t.sprint_name && <span className="text-muted">{t.sprint_name}</span>}<span className="ml-auto text-faint">{t.due_date ? `Due ${fmtDate(t.due_date)}` : ""}</span></div>
        </>
      )} />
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
