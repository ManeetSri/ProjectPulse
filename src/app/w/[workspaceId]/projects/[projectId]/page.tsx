import Link from "next/link";
import { notFound } from "next/navigation";
import { Chart } from "@/components/charts";
import { NewBugButton } from "@/components/dialogs/bug-dialog";
import { NewMeetingButton } from "@/components/dialogs/meeting-dialog";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { ActivityList } from "@/components/features/discussion";
import { Files } from "@/components/features/files";
import { Backlog, ClientTaskList, EditProjectButton, ProjectConfig, ProjectMembers } from "@/components/features/projects";
import { SprintList } from "@/components/features/sprints";
import { FilteredTasks } from "@/components/features/tasks";
import { BugLines, MeetingLines } from "@/components/lists";
import { Card, Empty, PageHeader, Progress, Stat, Status, Tabs } from "@/components/ui";
import { BUG_DONE, PROJECT_STATUSES, workflow } from "@/lib/constants";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { fmtBytes, fmtDate, percent, todayIn } from "@/lib/format";
import { countBy } from "@/lib/metrics";
import { canManageProject, canp, isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Activity, Attachment, Bug, ClientTask, Meeting, ProgressRow, Sprint, Task } from "@/lib/types";

export const metadata = { title: "Project" };

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ workspaceId: string; projectId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { workspaceId, projectId } = await params;
  const { tab: requested = "overview" } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const project = ctx.projects.find((p) => p.id === projectId);
  if (!project) notFound();
  const client = isClient(ctx);
  const manages = canManageProject(ctx, projectId) || canp(ctx, projectId, "project.manage_access") || canp(ctx, projectId, "project.delete");
  const base = `/w/${workspaceId}`;
  const here = `${base}/projects/${projectId}`;
  const tabs = client
    ? [["overview", "Overview"], ["bugs", "Bugs & feedback"], ["meetings", "Meetings"], ["files", "Shared files"]]
    : [["overview", "Overview"], ["backlog", "Backlog"], ["board", "Board"], ["sprints", "Sprints"], ["bugs", "Bugs"], ["meetings", "Meetings"], ["files", "Files"], ["activity", "Activity"], ["members", "Members"], ...(manages ? [["settings", "Settings"]] : [])];
  const tab = tabs.some(([k]) => k === requested) ? requested : "overview";
  const db = await createClient();
  const today = todayIn(ctx.profile.timezone);

  const header = (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-xs text-muted"><Link href={`${base}/projects`} className="hover:underline">Projects</Link> / {project.name}</nav>
      <PageHeader title={project.name}
        description={<span className="inline-flex flex-wrap items-center gap-2">{project.key}<Status options={PROJECT_STATUSES} value={project.status} />{project.client_name}</span>}
        actions={<><NewBugButton projectId={projectId} variant="secondary" />{!client && <NewTaskButton defaults={{ project_id: projectId }} />}<EditProjectButton project={project} /></>} />
      <Tabs active={tab} items={tabs.map(([key, label]) => ({ key, label, href: `${here}?tab=${key}` }))} />
    </>
  );

  let body;
  if (tab === "backlog" || tab === "board" || tab === "sprints") {
    const [tasks, sprintsRes] = await Promise.all([
      fetchAll<Task>(() => db.from("tasks").select("*").eq("project_id", projectId).order("position")),
      db.from("sprints").select("*").eq("project_id", projectId).order("start_date", { ascending: false }),
    ]);
    const sprints = unwrap<Sprint[]>(sprintsRes);
    body = tab === "backlog" ? <Backlog project={project} sprints={sprints} tasks={tasks.filter((t) => !t.sprint_id && t.status !== "done")} />
      : tab === "board" ? <FilteredTasks tasks={tasks} view="board" projectId={projectId} />
      : <SprintList project={project} sprints={sprints} tasks={tasks} />;
  } else if (tab === "bugs") {
    const bugs = await fetchAll<Bug>(() => db.from("bugs").select("*").eq("project_id", projectId).order("created_at", { ascending: false }));
    body = <Card title={`${bugs.length} reports`} flush actions={<Link href={`${base}/bugs?project=${projectId}`} className="text-sm font-medium text-accent-text hover:underline">Open in Bug Tracker</Link>}><BugLines bugs={bugs} base={base} /></Card>;
  } else if (tab === "meetings") {
    const meetings = unwrap<Meeting[]>(await db.from("meetings").select("*").eq("project_id", projectId).order("starts_at", { ascending: false }));
    body = <Card title="Meetings" flush actions={<NewMeetingButton projectId={projectId} small />}><MeetingLines meetings={meetings} base={base} zone={ctx.profile.timezone} empty="No meetings for this project." /></Card>;
  } else if (tab === "files") {
    // Row level security returns only the files this viewer may open.
    const files = await fetchAll<Attachment>(() => db.from("attachments").select("*").eq("project_id", projectId).eq("status", "ready").order("created_at", { ascending: false }));
    const own = files.filter((x) => x.entity_type === "project");
    const linked = files.filter((x) => x.entity_type !== "project");
    const href = (x: Attachment) => `${base}/${x.entity_type === "task" ? "tasks" : x.entity_type === "bug" ? "bugs" : "meetings"}/${x.entity_id}`;
    body = (
      <div className="space-y-4">
        <Files title="Project files" place={{ type: "project", id: projectId, projectId }} files={own} />
        <Card title={`On tasks, bugs and meetings (${linked.length})`} flush>
          {linked.length === 0 ? <Empty title="Nothing attached yet" /> : (
            <ul className="divide-y divide-line">
              {linked.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                  <a href={`/api/attachments/${x.id}`} className="min-w-0 truncate font-medium hover:underline">{x.file_name}</a>
                  <span className="flex items-center gap-3 text-xs text-muted">{fmtBytes(x.size_bytes)}
                    {client && x.entity_type === "task" ? <span>task</span> : <Link href={href(x)} className="text-accent-text hover:underline">Open {x.entity_type}</Link>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    );
  } else if (tab === "activity") {
    const activity = unwrap<Activity[]>(await db.from("activity_logs").select("*").eq("project_id", projectId).order("created_at", { ascending: false }).limit(100));
    body = <Card title="Project timeline"><ActivityList items={activity} /></Card>;
  } else if (tab === "members") {
    body = <ProjectMembers project={project} />;
  } else if (tab === "settings") {
    body = <ProjectConfig project={project} />;
  } else {
    const [progressRes, bugs, meetingsRes] = await Promise.all([
      db.rpc("project_progress", { p_workspace: workspaceId }),
      fetchAll<Bug>(() => db.from("bugs").select("*").eq("project_id", projectId).order("created_at", { ascending: false })),
      db.from("meetings").select("*").eq("project_id", projectId).eq("status", "scheduled").gte("ends_at", new Date().toISOString()).order("starts_at").limit(5),
    ]);
    const progress = unwrap<ProgressRow[]>(progressRes).find((r) => r.project_id === projectId);
    const openBugs = bugs.filter((b) => !BUG_DONE.includes(b.status));
    const tasks = client ? [] : await fetchAll<Task>(() => db.from("tasks").select("*").eq("project_id", projectId));
    const shared = client ? unwrap<ClientTask[]>(await db.rpc("client_tasks", { p_project: projectId })) : [];
    const done = percent(progress?.done_tasks ?? 0, progress?.total_tasks ?? 0);
    body = (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Completion" value={done === null ? "—" : `${done}%`} hint={`${progress?.done_tasks ?? 0} of ${progress?.total_tasks ?? 0} tasks`} />
          <Stat label={progress?.sprint_name ?? "Active sprint"} value={progress?.sprint_name ? `${percent(progress.sprint_done, progress.sprint_total) ?? 0}%` : "None"} hint={progress?.sprint_end ? `Ends ${fmtDate(progress.sprint_end)}` : undefined} />
          <Stat label={client ? "Your open items" : "Open bugs"} value={openBugs.length} hint={`${openBugs.filter((b) => b.severity === "critical").length} critical`} href={`${here}?tab=bugs`} />
          <Stat label="Deadline" value={project.deadline ? fmtDate(project.deadline) : "Not set"} tone={project.deadline && project.deadline < today && project.status !== "completed" ? "danger" : undefined} hint={project.start_date ? `Started ${fmtDate(project.start_date)}` : undefined} />
        </div>
        <Card title="About">
          <p className="text-sm whitespace-pre-wrap">{project.description || <span className="text-muted">No description.</span>}</p>
          {(project.client_name || project.client_contact) && <p className="mt-2 text-sm text-muted">Client: {[project.client_name, project.client_contact].filter(Boolean).join(" · ")}</p>}
          <div className="mt-3 max-w-md"><Progress value={done} /></div>
        </Card>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {client ? (
            <Card title="Shared work items" flush className="lg:col-span-2">{shared.length ? <ClientTaskList rows={shared} /> : <Empty title="Nothing has been shared yet" />}</Card>
          ) : (
            <Chart title="Tasks by status" kind="bars" xKey="name" xLabel="Status" series={[{ key: "count", label: "Tasks" }]}
              data={countBy(tasks, workflow(ctx.workspace.settings.workflow, project.settings).taskStatuses, (t) => t.status)} empty="No tasks yet" />
          )}
          <Card title="Upcoming meetings" flush><MeetingLines meetings={unwrap<Meeting[]>(meetingsRes)} base={base} zone={ctx.profile.timezone} /></Card>
          <Card title="Latest open bugs" flush><BugLines bugs={openBugs.slice(0, 5)} base={base} empty="No open bugs." /></Card>
        </div>
      </div>
    );
  }
  return <>{header}{body}</>;
}
