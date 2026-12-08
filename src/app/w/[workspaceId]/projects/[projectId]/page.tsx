import clsx from "clsx";
import { AlertTriangle, Bug as BugIcon, CalendarDays, CheckCircle2, ListTodo, Paperclip, Timer } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AssistButton } from "@/components/ai/assist";
import { NewBugButton } from "@/components/dialogs/bug-dialog";
import { NewMeetingButton } from "@/components/dialogs/meeting-dialog";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { AddPeople } from "@/components/features/assignments";
import { ActivityList } from "@/components/features/discussion";
import { Documents } from "@/components/features/documents";
import { Files } from "@/components/features/files";
import { Backlog, EditProjectButton, ProjectConfig, ProjectMembers, ProjectMenu, ProjectTasks } from "@/components/features/projects";
import { ClientMilestones, ClientTaskList } from "@/components/features/glance";
import { Milestones } from "@/components/features/milestones";
import { NewRequestButton } from "@/components/dialogs/request-dialog";
import { Requirements } from "@/components/features/requirements";
import { SprintList } from "@/components/features/sprints";
import { FilteredBoard } from "@/components/features/tasks";
import { TestCases } from "@/components/features/test-cases";
import { BugLines, MeetingLines, SprintLines } from "@/components/lists";
import { Crumbs } from "@/components/shell/crumbs";
import { ProjectSummary } from "@/components/project-summary";
import { AvatarGroup, BarList, Card, Empty, Metrics, Notice, Person, Progress, Row, Status, Tabs, textLink } from "@/components/ui";
import { BUG_DONE, PROJECT_STATUSES, workflow } from "@/lib/constants";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { fmtBytes, fmtDate, percent, todayIn } from "@/lib/format";
import { canManageProject, canManageTeam, canp, isClient } from "@/lib/permissions";
import { projectRows } from "@/lib/project-rows";
import { projectGroups } from "@/lib/project-tabs";
import { createClient } from "@/lib/supabase/server";
import type { Activity, Attachment, Bug, ClientMilestone, ClientTask, Meeting, Milestone, ProgressRow, ProjectDocument, Requirement, Sprint, Task, TestCase } from "@/lib/types";

export const metadata = { title: "Project" };

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ workspaceId: string; projectId: string }>; searchParams: Promise<{ tab?: string; milestone?: string }> }) {
  const { workspaceId, projectId } = await params;
  const { tab: requested = "overview", milestone } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const project = ctx.projects.find((p) => p.id === projectId);
  if (!project) {
    const other = ctx.otherProjects.find((p) => p.id === projectId);
    if (!other) notFound();
    return <ProjectSummary project={other} base={`/w/${workspaceId}`} />;
  }
  const client = isClient(ctx);
  const manages = canManageProject(ctx, projectId) || canp(ctx, projectId, "project.manage_access") || canp(ctx, projectId, "project.delete");
  const base = `/w/${workspaceId}`;
  const here = `${base}/projects/${projectId}`;
  const may = (permission: Parameters<typeof canp>[2]) => canp(ctx, projectId, permission);
  const groups = projectGroups({ client, manages, requirements: may("requirement.view"), documents: may("document.view"), tests: may("test.view") });
  const views = groups.flatMap((g) => g.views);
  const tab = views.some((v) => v.key === requested) ? requested : "overview";
  const group = groups.find((g) => g.views.some((v) => v.key === tab))!;
  const db = await createClient();
  const today = todayIn(ctx.profile.timezone);
  const names = Object.fromEntries(ctx.members.map((m) => [m.user_id, m.name]));
  const team = ctx.members.filter((m) => project.member_ids.includes(m.user_id));
  const summary = projectRows([project], ctx.members, [], [], null, today)[0];
  const label = views.find((v) => v.key === tab)!.label;

  const header = (
    <>
      <Crumbs items={[{ label: "Projects", href: "/projects" }, { label: project.name, href: `/projects/${projectId}` }, ...(tab === "overview" ? [] : [{ label }])]} />
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted"><span className="font-mono">{project.key}</span><Status options={PROJECT_STATUSES} value={project.status} />{project.client_name && <span>{project.client_name}</span>}</p>
          <h1 className="mt-1 text-[21px] leading-7 font-semibold tracking-tight break-words">{project.name}</h1>
          {project.description && <p className="mt-1 line-clamp-2 max-w-3xl text-[13px] text-muted">{project.description}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
            {summary.managers.length > 0 && <span className="flex items-center gap-1.5">Managed by <Person name={summary.managers[0]} />{summary.managers.length > 1 && `+${summary.managers.length - 1}`}</span>}
            <AvatarGroup names={team.map((m) => m.name)} max={6} empty="No members listed" />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {client && <NewRequestButton projectId={projectId} />}
          <NewBugButton projectId={projectId} variant="secondary" />
          {!client && <NewTaskButton defaults={{ project_id: projectId }} />}
          <EditProjectButton project={project} />
          <ProjectMenu projectId={projectId} page />
        </div>
      </div>
      <Tabs label="Project sections" active={group.label} items={groups.map((g) => ({ key: g.label, label: g.label, href: `${here}?tab=${g.views[0].key}` }))} />
      {group.views.length > 1 && (
        <nav aria-label={`${group.label} views`} className="mb-3 flex flex-wrap gap-1.5">
          {group.views.map((v) => (
            <Link key={v.key} href={`${here}?tab=${v.key}`} scroll={false} aria-current={v.key === tab ? "page" : undefined}
              className={clsx("rounded-full border px-3 py-1 text-xs transition-colors", v.key === tab ? "border-accent bg-accent-soft font-medium text-accent-text" : "border-line text-muted hover:bg-hover hover:text-ink")}>{v.label}</Link>
          ))}
        </nav>
      )}
    </>
  );

  let body;
  if (["tasks", "backlog", "board", "sprints"].includes(tab)) {
    const [tasks, sprintsRes] = await Promise.all([
      fetchAll<Task>(() => db.from("tasks").select("*").eq("project_id", projectId).order("position")),
      db.from("sprints").select("*").eq("project_id", projectId).order("start_date", { ascending: false }),
    ]);
    const sprints = unwrap<Sprint[]>(sprintsRes);
    body = tab === "backlog" ? <Backlog project={project} sprints={sprints} tasks={tasks.filter((t) => !t.sprint_id && t.status !== "done")} />
      : tab === "board" ? <FilteredBoard tasks={tasks} sprints={sprints} projectId={projectId} />
      : tab === "tasks" ? <ProjectTasks tasks={tasks} sprints={sprints} />
      : <SprintList project={project} sprints={sprints} tasks={tasks} />;
    if (tab === "sprints" || tab === "backlog") body = (
      <>
        <div className="mb-3 flex flex-wrap justify-end gap-2 empty:hidden">
          <AssistButton feature="sprint_plan" label="Suggest a sprint" projectId={projectId} />
          {tab === "sprints" && sprints.length > 0 && <>
            <AssistButton feature="report" label="Sprint summary" projectId={projectId} initial={{ kind: "sprint" }} />
            <AssistButton feature="report" label="Retrospective" projectId={projectId} initial={{ kind: "retrospective" }} />
          </>}
          {tab === "backlog" && <AssistButton feature="breakdown" label="Break down an idea" projectId={projectId} />}
        </div>
        {body}
      </>
    );
  } else if (tab === "work") {
    const shared = unwrap<ClientTask[]>(await db.rpc("client_tasks", { p_project: projectId }));
    body = <Card title={`Shared work items (${shared.length})`} description="Open an item to comment, and to accept finished work or ask for changes." flush>{shared.length ? <ClientTaskList rows={shared} /> : <Empty compact title="Nothing has been shared yet" />}</Card>;
  } else if (tab === "requirements" || tab === "tests" || tab === "documents") {
    // Row level security limits a client to what has been shared with them.
    const [requirements, tests, documents] = await Promise.all([
      tab === "documents" ? null : db.from("requirements").select("*").eq("project_id", projectId).order("number"),
      tab === "tests" ? db.from("test_cases").select("*").eq("project_id", projectId).is("archived_at", null).order("number") : null,
      tab === "documents" ? db.from("documents").select("*").eq("project_id", projectId).is("archived_at", null).order("updated_at", { ascending: false }) : null,
    ]);
    body = [requirements, tests, documents].some((r) => r?.error) ? <Notice tone="warning">This needs the latest database update.</Notice>
      : tab === "requirements" ? <Requirements projectId={projectId} rows={requirements!.data as Requirement[]} />
      : tab === "tests" ? <TestCases projectId={projectId} rows={tests!.data as TestCase[]} requirements={requirements!.data as Requirement[]} />
      : <Documents projectId={projectId} rows={documents!.data as ProjectDocument[]} />;
  } else if (tab === "milestones") {
    const [list, tasks] = await Promise.all([
      db.from("milestones").select("*").eq("project_id", projectId).order("due_date"),
      fetchAll<Task>(() => db.from("tasks").select("*").eq("project_id", projectId)),
    ]);
    body = <Milestones project={project} milestones={list.error ? null : (list.data as Milestone[])} tasks={tasks} initial={milestone} />;
  } else if (tab === "bugs") {
    const bugs = await fetchAll<Bug>(() => db.from("bugs").select("*").eq("project_id", projectId).order("created_at", { ascending: false }));
    body = <Card title={`Reports (${bugs.length})`} flush actions={<Link href={`${base}/bugs?project=${projectId}`} className={textLink}>Open in bug tracker</Link>}><BugLines bugs={bugs} base={base} names={client ? undefined : names} forClient={client} /></Card>;
  } else if (tab === "meetings") {
    const meetings = unwrap<Meeting[]>(await db.from("meetings").select("*").eq("project_id", projectId).order("starts_at", { ascending: false }));
    body = <Card title={`Meetings (${meetings.length})`} flush actions={<NewMeetingButton projectId={projectId} small />}><MeetingLines meetings={meetings} base={base} zone={ctx.profile.timezone} empty="No meetings for this project" /></Card>;
  } else if (tab === "files") {
    // Row level security returns only the files this viewer may open.
    const files = await fetchAll<Attachment>(() => db.from("attachments").select("*").eq("project_id", projectId).eq("status", "ready").order("created_at", { ascending: false }));
    const own = files.filter((x) => x.entity_type === "project");
    const linked = files.filter((x) => x.entity_type !== "project");
    const href = (x: Attachment) => `${base}/${{ task: client ? "shared" : "tasks", bug: "bugs", meeting: "meetings", request: "requests" }[x.entity_type as "task"]}/${x.entity_id}`;
    body = (
      <div className="space-y-4">
        <Files title="Project files" place={{ type: "project", id: projectId, projectId }} files={own} />
        <Card title={`On tasks, bugs, meetings and requests (${linked.length})`} flush>
          {linked.length === 0 ? <Empty compact icon={Paperclip} title="Nothing attached yet" /> : (
            <ul className="divide-y divide-line">
              {linked.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px] hover:bg-hover">
                  <a href={`/api/attachments/${x.id}`} className="min-w-0 truncate font-medium hover:text-accent-text">{x.file_name}</a>
                  <span className="flex items-center gap-3 text-xs text-muted">{fmtBytes(x.size_bytes)}<span>{names[x.uploaded_by ?? ""] ?? "System"}</span><span>{fmtDate(x.created_at, ctx.profile.timezone)}</span>
                    <Link href={href(x)} scroll={false} className={textLink}>Open {x.entity_type}</Link>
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
    body = <Card title="Project timeline" flush><ActivityList items={activity} /></Card>;
  } else if (tab === "members") {
    body = <ProjectMembers project={project} />;
  } else if (tab === "settings") {
    body = <ProjectConfig project={project} />;
  } else {
    const [progressRes, bugs, meetingsRes, tasks, sharedRes, activeRes, activityRes, milestonesRes] = await Promise.all([
      db.rpc("project_progress", { p_workspace: workspaceId }),
      fetchAll<Bug>(() => db.from("bugs").select("*").eq("project_id", projectId).order("created_at", { ascending: false })),
      db.from("meetings").select("*").eq("project_id", projectId).eq("status", "scheduled").gte("ends_at", new Date().toISOString()).order("starts_at").limit(5),
      client ? Promise.resolve([] as Task[]) : fetchAll<Task>(() => db.from("tasks").select("*").eq("project_id", projectId)),
      client ? db.rpc("client_tasks", { p_project: projectId }) : null,
      client ? null : db.from("sprints").select("*").eq("project_id", projectId).eq("status", "active"),
      client ? null : db.from("activity_logs").select("*").eq("project_id", projectId).order("created_at", { ascending: false }).limit(8),
      client ? db.rpc("client_milestones", { p_project: projectId }) : null,
    ]);
    const progress = unwrap<ProgressRow[]>(progressRes).find((r) => r.project_id === projectId);
    const openBugs = bugs.filter((b) => !BUG_DONE.includes(b.status));
    const shared = sharedRes ? unwrap<ClientTask[]>(sharedRes) : [];
    const active = activeRes ? unwrap<Sprint[]>(activeRes) : [];
    const sprintLines = client
      ? progress?.sprint_name && progress.sprint_end ? [{ id: projectId, project_id: projectId, name: progress.sprint_name, status: "active" as const, start_date: "", end_date: progress.sprint_end, total: progress.sprint_total, done: progress.sprint_done }] : []
      : active.map((s) => { const own = tasks.filter((t) => t.sprint_id === s.id); return { ...s, total: own.length, done: own.filter((t) => t.status === "done").length }; });
    const activity = activityRes ? unwrap<Activity[]>(activityRes) : [];
    const done = percent(progress?.done_tasks ?? 0, progress?.total_tasks ?? 0);
    const overdue = tasks.filter((t) => t.status !== "done" && t.due_date && t.due_date < today).length;
    const late = !!project.deadline && project.deadline < today && project.status !== "completed";
    const flow = workflow(ctx.workspace.settings.workflow, project.settings);
    body = (
      <div className="space-y-4">
        <Metrics items={[
          { label: "Completion", value: done === null ? "—" : `${done}%`, hint: `${progress?.done_tasks ?? 0} of ${progress?.total_tasks ?? 0} tasks`, icon: CheckCircle2 },
          ...(client ? [] : [
            { label: "Open tasks", value: tasks.filter((t) => t.status !== "done").length, href: `${here}?tab=tasks`, icon: ListTodo },
            { label: "Overdue", value: overdue, tone: overdue ? "danger" as const : undefined, href: `${here}?tab=tasks`, icon: AlertTriangle },
          ]),
          { label: client ? "Your open items" : "Open bugs", value: openBugs.length, hint: `${openBugs.filter((b) => b.severity === "critical").length} critical`, href: `${here}?tab=bugs`, icon: BugIcon },
          { label: "Active sprint", value: progress?.sprint_name ? `${percent(progress.sprint_done, progress.sprint_total) ?? 0}%` : "None", hint: progress?.sprint_name ?? undefined, icon: Timer },
          { label: "Due date", value: project.deadline ? fmtDate(project.deadline) : "Not set", tone: late ? "danger" as const : undefined, hint: late ? "Past due" : undefined, icon: CalendarDays },
        ].slice(0, 6)} />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <div className="min-w-0 space-y-4 xl:col-span-2">
            <Card title="Progress" actions={<>
              <AssistButton feature="progress" label="Explain with AI" projectId={projectId} />
              {!client && <AssistButton feature="report" label="Status report" projectId={projectId} initial={{ kind: "status" }} />}
            </>}><Progress value={done} label="Project completion" />
              {!client && <div className="mt-4"><BarList empty="No tasks yet" items={flow.taskStatuses.map((s) => ({ label: s.label, tone: s.tone, count: tasks.filter((t) => t.status === s.value).length, href: `${here}?tab=board` }))} /></div>}
            </Card>
            {client && <ClientMilestones rows={(milestonesRes?.data ?? []) as ClientMilestone[]} />}
            {client && <Card title="Shared work items" flush>{shared.length ? <ClientTaskList rows={shared} /> : <Empty compact title="Nothing has been shared yet" />}</Card>}
            <Card title="Latest open bugs" flush actions={<Link href={`${here}?tab=bugs`} className={textLink}>View all</Link>}><BugLines bugs={openBugs.slice(0, 5)} base={base} empty="No open bugs" names={client ? undefined : names} forClient={client} /></Card>
            {!client && <Card title="Recent activity" flush actions={<Link href={`${here}?tab=activity`} className={textLink}>Timeline</Link>}><ActivityList items={activity} /></Card>}
          </div>
          <div className="min-w-0 space-y-4">
            <Card title="Current sprint" flush><SprintLines sprints={sprintLines} base={base} projects={{ [projectId]: project.name }} linkProject={client} /></Card>
            <Card title="Details"><dl>
              <Row label="Start date">{fmtDate(project.start_date)}</Row>
              <Row label="Due date">{fmtDate(project.deadline)}</Row>
              <Row label="Created">{fmtDate(project.created_at, ctx.profile.timezone)}</Row>
              <Row label="Clients">{[ctx.members.filter((m) => m.role === "client" && project.member_ids.includes(m.user_id)).map((m) => m.name).join(", "), project.client_name, project.client_contact].filter(Boolean).join(" · ") || "—"}</Row>
            </dl></Card>
            <Card title={`Team (${team.length})`} flush actions={!client && <Link href={`${here}?tab=members`} className={textLink}>{canManageTeam(ctx, projectId) ? "Manage" : "View"}</Link>}>
              {team.length === 0 ? <Empty compact title="No members listed" action={<AddPeople project={project} small />} /> : <ul className="divide-y divide-line">{team.slice(0, 8).map((m) => <li key={m.user_id} className="flex items-center justify-between gap-2 px-4 py-2 text-[13px]"><Person name={m.name} /><span className="truncate text-[11px] text-faint">{m.job_title}</span></li>)}</ul>}
            </Card>
            <Card title="Upcoming meetings" flush><MeetingLines meetings={unwrap<Meeting[]>(meetingsRes)} base={base} zone={ctx.profile.timezone} /></Card>
          </div>
        </div>
      </div>
    );
  }
  return <>{header}{body}</>;
}
