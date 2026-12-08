"use client";
import { useStored } from "@/lib/client-store";
import { TimeAgo } from "../time-ago";
import clsx from "clsx";
import { FolderKanban, LayoutGrid, Link2, MoreHorizontal, Pencil, Table2, Trash2, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PROJECT_STATUSES, ROLES, TASK_PRIORITIES, TASK_STATUSES } from "@/lib/constants";
import { fmtDate, percent, todayIn } from "@/lib/format";
import { can, canManageProject, canManageTeam, canp, isClient, isWritable, mayStaff } from "@/lib/permissions";
import type { ProjectRow } from "@/lib/project-rows";
import type { Project, Sprint, Task } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { NewTaskButton } from "../dialogs/task-dialog";
import { NewProjectButton, ProjectDialog } from "../dialogs/project-dialog";
import { useFeedback } from "../feedback";
import { Menu, type MenuItem } from "../menu";
import { SearchInput, Segmented, Select, Toolbar } from "../toolbar";
import { AvatarGroup, Button, buttonClass, Card, Empty, IconButton, Level, Person, Progress, rowLink, Status } from "../ui";
import { mustAffect, useRun } from "../use-run";
import { DialogButton, useLookups } from "../workspace-context";
import { useTrash } from "../use-trash";
import { AddPeople, ProjectRoleControl, useAssignments } from "./assignments";
import { TaskTable, useTaskFilters, type SprintName } from "./tasks";

export function EditProjectButton({ project }: { project: Project }) {
  const { ws } = useLookups();
  if (!canManageProject(ws, project.id)) return null;
  return <DialogButton label={<><Pencil size={14} />Edit</>} dialog={(close) => <ProjectDialog project={project} onClose={close} />} />;
}

/** Contextual actions for one project, limited to what the viewer may do. */
export function ProjectMenu({ projectId, page }: { projectId: string; page?: boolean }) {
  const { ws, projectOf } = useLookups();
  const { run } = useRun();
  const { confirm, toast } = useFeedback();
  const { trash } = useTrash();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const project = projectOf(projectId);
  if (!project) return null;
  const here = `/w/${ws.workspace.id}/projects/${project.id}`;
  const client = isClient(ws);
  const manages = canManageProject(ws, project.id);
  const items: MenuItem[] = [];
  if (!page) items.push({ label: "Open project", href: here });
  if (!client) items.push({ label: "Task board", href: `${here}?tab=board` }, { label: "Sprints", href: `${here}?tab=sprints` });
  items.push({ label: "Copy link", icon: Link2, onSelect: () => void navigator.clipboard.writeText(`${window.location.origin}${here}`).then(() => toast("Link copied"), () => toast("Copy failed", "error")) });
  if (manages) {
    const archived = project.status === "archived";
    items.push({ type: "separator" }, { label: "Edit project", icon: Pencil, onSelect: () => setEditing(true) }, { label: "Project settings", href: `${here}?tab=settings` },
      { label: archived ? "Restore project" : "Archive project", onSelect: async () => {
        if (!archived && !(await confirm({ title: `Archive ${project.name}?`, body: "It stays readable and can be restored by setting its status back.", confirmLabel: "Archive" }))) return;
        await run((db) => mustAffect(db.from("projects").update({ status: archived ? "active" : "archived" }).eq("id", project.id).select("id")), archived ? "Project restored" : "Project archived");
      } });
  }
  if (isWritable(ws) && canp(ws, project.id, "project.delete")) items.push({ label: "Delete project", icon: Trash2, danger: true, onSelect: async () => {
    if (await trash("project", project.id, project.name, "The project and everything in it disappears from views and reports until restored.") && page) router.push(`/w/${ws.workspace.id}/projects`);
  } });
  return (
    <>
      <Menu label={`Actions for ${project.name}`} items={items} {...(page ? { triggerClass: `${buttonClass()} !px-2`, trigger: <MoreHorizontal size={16} aria-hidden /> } : {})} />
      {editing && <ProjectDialog project={project} onClose={() => setEditing(false)} />}
    </>
  );
}

const SORTS = [["name", "Name"], ["updated", "Recently updated"], ["due", "Due date"], ["progress", "Progress"]] as const;

export function ProjectDirectory({ rows, emptyView }: { rows: ProjectRow[]; emptyView: boolean }) {
  const { ws } = useLookups();
  const base = `/w/${ws.workspace.id}`;
  const today = todayIn(ws.profile.timezone);
  const client = isClient(ws);
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("");
  const [manager, setManager] = useState("");
  const [sort, setSort] = useState<(typeof SORTS)[number][0]>("name");
  const [savedView, choose] = useStored("pp-project-view");
  const view = savedView === "grid" ? "grid" : "list";
  const managers = [...new Map(rows.flatMap((r) => r.managerIds.map((id, i) => [id, r.managers[i]] as const)))];
  const q = term.trim().toLowerCase();
  const shown = rows
    .filter((r) => (!q || `${r.name} ${r.key} ${r.client} ${r.description}`.toLowerCase().includes(q)) && (!status || r.status === status) && (!manager || r.managerIds.includes(manager)))
    .sort((a, b) => sort === "updated" ? b.updated.localeCompare(a.updated) : sort === "due" ? (a.due ?? "9999").localeCompare(b.due ?? "9999") : sort === "progress" ? (percent(b.done, b.total) ?? -1) - (percent(a.done, a.total) ?? -1) : a.name.localeCompare(b.name));
  const href = (r: ProjectRow) => `${base}/projects/${r.id}`;
  const late = (r: ProjectRow) => !!r.due && r.due < today && !["completed", "archived"].includes(r.status);
  const due = (r: ProjectRow) => (r.due ? <span className={clsx("whitespace-nowrap", late(r) && "font-medium text-danger")}>{fmtDate(r.due)}{late(r) && <span className="sr-only"> overdue</span>}</span> : <span className="text-faint">—</span>);
  const empty = <Empty icon={FolderKanban} title={emptyView ? "No projects here" : "No projects match"} hint={emptyView ? (client ? "Projects shared with you will appear here." : "Create a project, or ask a workspace admin to add you to one.") : "Try clearing the search or filters."} action={emptyView ? <NewProjectButton /> : undefined} />;

  const columns: Column<ProjectRow>[] = [
    { key: "name", header: "Project", sort: (r) => r.name.toLowerCase(), className: "w-full min-w-48", cell: (r) => (
      <div className="max-w-md"><p><Link className={rowLink} href={href(r)}>{r.name}</Link><span className="ml-2 font-mono text-[11px] text-faint">{r.key}</span></p><p className="line-clamp-1 text-xs text-faint">{r.description || r.client || "No description"}</p></div>
    ) },
    { key: "status", header: "Status", sort: (r) => r.status, cell: (r) => <Status options={PROJECT_STATUSES} value={r.status} /> },
    { key: "progress", header: "Progress", from: "md", sort: (r) => percent(r.done, r.total) ?? -1, cell: (r) => <div className="w-32"><Progress value={percent(r.done, r.total)} label={`${r.name} completion`} /><p className="text-[11px] text-faint">{r.done} of {r.total} tasks</p></div> },
    { key: "managers", header: "Manager", from: "xl", sort: (r) => r.managers[0] ?? "~", cell: (r) => <span className="block max-w-40 whitespace-nowrap"><Person name={r.managers[0]} empty="—" /></span> },
    { key: "team", header: "Members", from: "lg", sort: (r) => r.team.length, cell: (r) => <AvatarGroup names={r.team} /> },
    { key: "start", header: "Start", from: "2xl", sort: (r) => r.start ?? "9999", cell: (r) => <span className="whitespace-nowrap">{fmtDate(r.start)}</span> },
    { key: "due", header: "Due", from: "lg", sort: (r) => r.due ?? "9999", cell: due },
    { key: "updated", header: "Updated", from: "2xl", sort: (r) => r.updated, cell: (r) => <span className="whitespace-nowrap text-muted"><TimeAgo value={r.updated} /></span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: (r) => <ProjectMenu projectId={r.id} /> },
  ];

  return (
    <>
      <Toolbar end={<Segmented label="Layout" value={view} onChange={choose} options={[{ value: "list", label: "List", icon: Table2 }, { value: "grid", label: "Grid", icon: LayoutGrid }]} />}>
        <SearchInput value={term} onChange={setTerm} placeholder="Search projects" />
        <Select label="Status" value={status} onChange={setStatus} options={PROJECT_STATUSES} />
        {managers.length > 0 && <Select label="Manager" value={manager} onChange={setManager} options={managers.map(([value, label]) => ({ value, label }))} />}
        {view === "grid" && <Select label="Sort" value={sort} all={null} onChange={(v) => setSort(v as typeof sort)} options={SORTS.map(([value, label]) => ({ value, label: `Sort: ${label}` }))} />}
      </Toolbar>
      {view === "list" ? (
        <DataTable label="Projects" rows={shown} columns={columns} rowKey={(r) => r.id} href={href} empty={empty}
          card={(r) => (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><Link className={rowLink} href={href(r)}>{r.name}</Link><p className="text-[11px] text-faint">{r.key}{r.client && ` · ${r.client}`}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs"><Status options={PROJECT_STATUSES} value={r.status} />{r.due && due(r)}</div>
                <Progress className="mt-2" value={percent(r.done, r.total)} label={`${r.name} completion`} /></div>
              <ProjectMenu projectId={r.id} />
            </div>
          )} />
      ) : shown.length === 0 ? <div className="card">{empty}</div> : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((r) => (
            <li key={r.id} className="card relative flex flex-col transition-colors focus-within:border-accent hover:border-line-strong">
              <div className="flex items-start gap-2 p-4 pb-2">
                <div className="min-w-0 flex-1"><Link href={href(r)} className="block truncate text-sm font-semibold after:absolute after:inset-0">{r.name}</Link><p className="truncate text-[11px] text-faint"><span className="font-mono">{r.key}</span>{r.client && ` · ${r.client}`}</p></div>
                <span className="relative z-10"><ProjectMenu projectId={r.id} /></span>
              </div>
              <p className="line-clamp-2 min-h-8 flex-1 px-4 text-xs text-muted">{r.description || "No description."}</p>
              <div className="space-y-2 p-4 pt-3">
                <Progress value={percent(r.done, r.total)} label={`${r.name} completion`} />
                <div className="flex flex-wrap gap-x-3 text-[11px] text-muted"><span>{r.done} of {r.total} tasks</span><span>{r.openBugs} open bugs</span>{!!r.overdue && <span className="font-medium text-danger">{r.overdue} overdue</span>}</div>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2 text-[11px] text-faint">
                <span className="flex items-center gap-2"><Status options={PROJECT_STATUSES} value={r.status} /></span>
                <span className="flex items-center gap-2"><span>{fmtDate(r.start)} → {due(r)}</span><span className="relative z-10"><AvatarGroup names={r.team} max={3} size={20} /></span></span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Backlog with one-click planning into an open sprint. */
export function Backlog({ project, tasks, sprints }: { project: Project; tasks: Task[]; sprints: Sprint[] }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { filtered, bar } = useTaskFilters(tasks, { hide: ["project", "status"] });
  const open = sprints.filter((s) => s.status !== "completed");
  const manages = canManageProject(ws, project.id);
  return (
    <>
      {bar(<NewTaskButton defaults={{ project_id: project.id }} label="New task" />)}
      <TaskTable tasks={filtered} showProject={false} emptyHint="Everything is planned."
        rowAction={manages && open.length ? (t) => (
          <select aria-label={`Add ${t.key} to sprint`} className="control !w-32" disabled={busy} value=""
            onChange={(e) => void run((db) => mustAffect(db.from("tasks").update({ sprint_id: e.target.value }).eq("id", t.id).select("id")), `${t.key} added to sprint`)}>
            <option value="">Plan into…</option>
            {open.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        ) : undefined} />
    </>
  );
}

export function ProjectTasks({ tasks, sprints }: { tasks: Task[]; sprints: SprintName[] }) {
  const { filtered, bar } = useTaskFilters(tasks, { sprints, hide: ["project"] });
  return <>{bar()}<TaskTable tasks={filtered} sprints={sprints} showProject={false} emptyHint={tasks.length ? "Nothing matches these filters." : "This project has no tasks yet."} /></>;
}

export function ProjectMembers({ project }: { project: Project }) {
  const { ws } = useLookups();
  const { remove } = useAssignments();
  const [term, setTerm] = useState("");
  const manages = canManageTeam(ws, project.id);
  const inProject = ws.members.filter((m) => project.member_ids.includes(m.user_id));
  const shown = inProject.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(term.trim().toLowerCase()));

  const columns: Column<(typeof inProject)[number]>[] = [
    { key: "name", header: "Member", sort: (m) => m.name.toLowerCase(), className: "w-full min-w-40", cell: (m) => <div className="max-w-xs"><Person name={m.name} /><p className="truncate text-[11px] text-faint">{m.email}</p></div> },
    { key: "workspace", header: "Workspace role", from: "md", sort: (m) => m.role, cell: (m) => <Status options={ROLES} value={m.role} /> },
    { key: "project", header: "Project role", cell: (m) => <ProjectRoleControl project={project} member={m} /> },
    { key: "joined", header: "Joined workspace", from: "xl", sort: (m) => m.created_at, cell: (m) => <span className="whitespace-nowrap text-muted">{fmtDate(m.created_at, ws.profile.timezone)}</span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: (m) => manages && !m.all_projects && mayStaff(ws, m, project.project_roles[m.user_id]) && <IconButton label={`Remove ${m.name}`} danger onClick={() => void remove(project, m)}><X size={15} /></IconButton> },
  ];

  return (
    <div>
      <Toolbar end={<AddPeople project={project} />}>
        <SearchInput value={term} onChange={setTerm} placeholder="Search the project team" />
      </Toolbar>
      <DataTable label="Project team" rows={shown} columns={columns} rowKey={(m) => m.user_id}
        empty={<Empty icon={UserPlus} title={inProject.length ? "Nobody matches" : "Nobody is on this project yet"} hint={inProject.length ? undefined : "Joining the workspace does not add anyone to a project."} action={inProject.length ? undefined : <AddPeople project={project} />} />} />
      <p className="mt-2 text-xs text-muted">Only the people listed here, and workspace owners and admins, can work on this project.{manages && !can(ws, "project.access_all") && " You can add and remove developers and QA; a workspace admin handles managers and clients."}</p>
    </div>
  );
}

export function ProjectConfig({ project }: { project: Project }) {
  const { ws, flow } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const { trash } = useTrash();
  const router = useRouter();
  const inherited = flow().taskStatuses;
  const [labels, setLabels] = useState<Record<string, string>>(project.settings.taskLabels ?? {});
  const [hidden, setHidden] = useState<string[]>(project.settings.hiddenTaskStatuses ?? ws.workspace.settings.workflow?.hiddenTaskStatuses ?? []);
  const locked = !canManageProject(ws, project.id);
  const save = (settings: Project["settings"], message: string) => run((db) => mustAffect(db.from("projects").update({ settings }).eq("id", project.id).select("id")), message);

  return (
    <div className="max-w-3xl space-y-4">
      <Card title="Details" description="Name, client, dates, status and team." actions={<EditProjectButton project={project} />}>
        <p className="text-[13px] text-muted">Key <span className="font-mono text-ink">{project.key}</span> prefixes task and bug IDs and cannot be changed.</p>
      </Card>
      <Card title="Task workflow for this project" actions={<Button small disabled={busy || locked} onClick={async () => { if (await save({}, "Using workspace defaults")) { setLabels({}); setHidden(ws.workspace.settings.workflow?.hiddenTaskStatuses ?? []); } }}>Use workspace defaults</Button>}>
        <p className="mb-3 text-xs text-muted">Rename stages or hide ones this project does not use. Not planned yet and Done are always available.</p>
        <div className="space-y-2">
          {TASK_STATUSES.map((s) => (
            <div key={s.value} className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3">
              <span className="text-xs text-muted">{s.label}</span>
              <input aria-label={`Name for ${s.label}`} className="control" maxLength={30} disabled={locked} placeholder={inherited.find((i) => i.value === s.value)?.label} value={labels[s.value] ?? ""} onChange={(e) => setLabels({ ...labels, [s.value]: e.target.value })} />
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" className="check" disabled={locked || s.value === "backlog" || s.value === "done"} checked={!hidden.includes(s.value)}
                  onChange={(e) => setHidden(e.target.checked ? hidden.filter((h) => h !== s.value) : [...hidden, s.value])} />Shown
              </label>
            </div>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <Button variant="primary" disabled={busy || locked} onClick={() => void save({ taskLabels: labels, hiddenTaskStatuses: hidden }, "Workflow saved")}>Save workflow</Button>
        </div>
      </Card>
      <Card title="Sprint policy">
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" className="check mt-0.5" checked={project.allow_parallel_sprints} disabled={busy || locked}
            onChange={(e) => void run((db) => mustAffect(db.from("projects").update({ allow_parallel_sprints: e.target.checked }).eq("id", project.id).select("id")), "Sprint policy saved")} />
          <span>Allow more than one active sprint at the same time<span className="block text-xs text-muted">Off by default to prevent overlapping sprints.</span></span>
        </label>
      </Card>
      {isWritable(ws) && (!locked || canp(ws, project.id, "project.delete")) && (
        <Card title="Danger zone" className="!border-danger-line" flush>
          {!locked && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
              <div><p className="text-[13px] font-medium">{project.status === "archived" ? "Restore" : "Archive"} {project.name}</p><p className="text-xs text-muted">Archived projects stay readable and can be restored.</p></div>
              <Button disabled={busy} onClick={async () => {
                const archived = project.status === "archived";
                if (!archived && !(await confirm({ title: `Archive ${project.name}?`, body: "It stays readable and can be restored by setting its status back.", confirmLabel: "Archive" }))) return;
                await run((db) => mustAffect(db.from("projects").update({ status: archived ? "active" : "archived" }).eq("id", project.id).select("id")), archived ? "Project restored" : "Project archived");
              }}>{project.status === "archived" ? "Restore project" : "Archive project"}</Button>
            </div>
          )}
          {canp(ws, project.id, "project.delete") && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div><p className="text-[13px] font-medium">Delete {project.name}</p><p className="text-xs text-muted">Moves the project and everything in it to trash.</p></div>
              <Button variant="danger" disabled={busy} onClick={async () => {
                if (await trash("project", project.id, project.name, "The project and everything in it disappears from views and reports until restored.")) router.push(`/w/${ws.workspace.id}/projects`);
              }}><Trash2 size={14} />Delete project</Button>
            </div>
          )}
        </Card>
      )}
    </div>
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
              <td className="w-full min-w-40"><Link className={rowLink} href={`/w/${ws.workspace.id}/shared/${t.id}`}>{t.title}</Link><span className="block font-mono text-[11px] text-faint">{t.key}</span></td>
              <td><Status options={f.taskStatuses} value={t.status} /></td><td className="hidden md:table-cell"><Level options={TASK_PRIORITIES} value={t.priority} /></td>
              <td className="hidden whitespace-nowrap lg:table-cell">{t.sprint_name ?? "—"}</td><td className="whitespace-nowrap">{fmtDate(t.due_date)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
