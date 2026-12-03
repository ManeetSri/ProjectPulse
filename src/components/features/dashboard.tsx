"use client";
import { FolderKanban, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { PROJECT_STATUSES } from "@/lib/constants";
import { addDays, dateKey, fmtDate, percent, todayIn } from "@/lib/format";
import { canManageProject, isClient } from "@/lib/permissions";
import type { ProjectRow } from "@/lib/project-rows";
import type { Task } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { NewProjectButton } from "../dialogs/project-dialog";
import { Menu } from "../menu";
import { useCreate } from "../shell/create";
import { SearchInput, Segmented, Select } from "../toolbar";
import { AvatarGroup, Badge, Button, Empty, IconButton, Progress, rowLink, Status, textLink } from "../ui";
import { useLookups } from "../workspace-context";
import { inScope, TaskTable } from "./tasks";

export function DashboardControls({ period, project }: { period: number; project: string }) {
  const { ws } = useLookups();
  const { items, create } = useCreate();
  const router = useRouter();
  const [pending, start] = useTransition();
  const go = (next: { period?: number; project?: string }) => {
    const q = new URLSearchParams();
    const p = next.period ?? period, id = next.project ?? project;
    if (p !== 30) q.set("period", String(p));
    if (id) q.set("project", id);
    router.replace(`/w/${ws.workspace.id}/overview${q.size ? `?${q}` : ""}`, { scroll: false });
  };
  const quick = items.filter((i) => ["task", "bug", "meeting"].includes(i.kind));
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Select label="Project" value={project} onChange={(v) => go({ project: v })} all="All projects" options={ws.projects.map((p) => ({ value: p.id, label: p.name }))} />
      <Segmented label="Reporting period" value={String(period)} onChange={(v) => go({ period: Number(v) })} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
      <IconButton label="Refresh data" className="!size-8" disabled={pending} onClick={() => start(() => router.refresh())}><RefreshCw size={15} className={pending ? "animate-spin" : undefined} /></IconButton>
      <div className="ml-auto flex flex-wrap gap-2">
        {quick.map((i, n) => <Button key={i.kind} variant={n === 0 ? "primary" : "secondary"} onClick={() => create(i.kind)}><i.icon size={14} aria-hidden />{i.label}</Button>)}
      </div>
    </div>
  );
}

export function ProjectOverview({ rows }: { rows: ProjectRow[] }) {
  const { ws } = useLookups();
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("");
  const base = `/w/${ws.workspace.id}`;
  const today = todayIn(ws.profile.timezone);
  const client = isClient(ws);
  const shown = rows.filter((r) => (!status || r.status === status) && `${r.name} ${r.key}`.toLowerCase().includes(term.trim().toLowerCase()));
  const columns: Column<ProjectRow>[] = [
    { key: "name", header: "Project", sort: (r) => r.name.toLowerCase(), className: "w-full min-w-40", cell: (r) => <><Link className={rowLink} href={`${base}/projects/${r.id}`}>{r.name}</Link><p className="font-mono text-[11px] text-faint">{r.key}</p></> },
    { key: "status", header: "Status", from: "md", sort: (r) => r.status, cell: (r) => <Status options={PROJECT_STATUSES} value={r.status} /> },
    { key: "progress", header: "Progress", sort: (r) => percent(r.done, r.total) ?? -1, cell: (r) => <div className="w-36"><Progress value={percent(r.done, r.total)} label={`${r.name} completion`} /><p className="text-[11px] whitespace-nowrap text-faint">{r.done} done · {r.total - r.done} remaining</p></div> },
    ...(client ? [] : [{ key: "overdue", header: "Overdue", from: "lg" as const, sort: (r: ProjectRow) => r.overdue ?? 0, cell: (r: ProjectRow) => (r.overdue ? <Badge tone="danger">{r.overdue}</Badge> : <span className="text-faint">0</span>) }]),
    { key: "bugs", header: "Open bugs", from: "xl", sort: (r) => r.openBugs, cell: (r) => <span className="tabular-nums">{r.openBugs}</span> },
    { key: "team", header: "Team", from: "2xl", cell: (r) => <div title={r.managers.length ? `Managed by ${r.managers.join(", ")}` : undefined}><AvatarGroup names={r.team} /></div> },
    { key: "due", header: "Due", from: "lg", sort: (r) => r.due ?? "9999", cell: (r) => r.due ? <span className={r.due < today && r.status !== "completed" ? "whitespace-nowrap text-danger" : "whitespace-nowrap"}>{fmtDate(r.due)}</span> : <span className="text-faint">—</span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: (r) => (
      <Menu label={`Actions for ${r.name}`} items={[
        { label: "Open project", href: `${base}/projects/${r.id}` },
        ...(client ? [] : [{ label: "Task board", href: `${base}/projects/${r.id}?tab=board` }, { label: "Sprints", href: `${base}/projects/${r.id}?tab=sprints` }]),
        { label: "Bugs", href: `${base}/projects/${r.id}?tab=bugs` },
        ...(canManageProject(ws, r.id) ? [{ label: "Project settings", href: `${base}/projects/${r.id}?tab=settings` }] : []),
      ]} />
    ) },
  ];
  return (
    <section aria-labelledby="dash-projects">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="dash-projects" className="text-sm font-semibold">Projects</h2>
        <Link href={`${base}/projects`} className={textLink}>View all</Link>
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
          <SearchInput value={term} onChange={setTerm} placeholder="Search projects" className="sm:!w-48" />
          <Select label="Status" value={status} onChange={setStatus} options={PROJECT_STATUSES} />
        </div>
      </div>
      <DataTable label="Projects" rows={shown} columns={columns} rowKey={(r) => r.id} href={(r) => `${base}/projects/${r.id}`} pageSize={6}
        empty={rows.length ? undefined : <Empty icon={FolderKanban} title="No projects yet" hint={client ? "Projects shared with you will appear here." : "Create a project and add your team."} action={<NewProjectButton />} />} />
    </section>
  );
}

const TABS = [["mine", "Assigned to me"], ["created", "Created by me"], ["soon", "Due soon"], ["overdue", "Overdue"], ["done", "Completed"]] as const;

export function TaskOverview({ tasks, days, title = "Tasks" }: { tasks: Task[]; days: number; title?: string }) {
  const { ws } = useLookups();
  const zone = ws.profile.timezone;
  const today = todayIn(zone);
  const [scope, setScope] = useState<(typeof TABS)[number][0]>("mine");
  const lists = useMemo(() => {
    const since = addDays(today, -(days - 1));
    return Object.fromEntries(TABS.map(([key]) => [key, tasks.filter((t) => inScope(t, key, ws.userId, today) && (key !== "done" || (!!t.completed_at && dateKey(t.completed_at, zone) >= since)))]));
  }, [tasks, days, today, ws.userId, zone]);
  return (
    <section aria-labelledby="dash-tasks">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="dash-tasks" className="text-sm font-semibold">{title}</h2>
        <Link href={`/w/${ws.workspace.id}/tasks?scope=${scope}`} className={textLink}>Open full list</Link>
        <div className="ml-auto max-w-full"><Segmented label="Task filter" value={scope} onChange={setScope} options={TABS.map(([value, label]) => ({ value, label, count: lists[value].length }))} /></div>
      </div>
      <TaskTable key={scope} compact tasks={lists[scope]} pageSize={6} empty={<Empty compact title={scope === "mine" ? "Nothing is assigned to you right now" : scope === "done" ? `Nothing completed in the last ${days} days` : "No tasks here"} />} />
    </section>
  );
}
