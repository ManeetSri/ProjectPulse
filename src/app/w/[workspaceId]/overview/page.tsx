import { AlertTriangle, Bug as BugIcon, CalendarDays, CheckCircle2, CircleDot, FolderKanban, ListTodo, Timer, Video } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chart } from "@/components/charts";
import { DashboardControls, ProjectOverview, TaskOverview } from "@/components/features/dashboard";
import { DashboardGrid, type Widget } from "@/components/features/dashboard-layout";
import { ClientMilestones } from "@/components/features/milestones";
import { RequestLines } from "@/components/features/requests";
import { ActivityList } from "@/components/features/discussion";
import { ClientTaskList } from "@/components/features/projects";
import { TaskTable } from "@/components/features/tasks";
import { BugLines, MeetingLines, SprintLines, type SprintSummary } from "@/components/lists";
import { BarList, Card, Empty, Metrics, Notice, textLink, type Metric } from "@/components/ui";
import { BUG_DONE, ROLES, optionOf, workflow } from "@/lib/constants";
import { fetchAll, unwrap, withWorkspace } from "@/lib/data";
import type { DashboardLayout } from "@/lib/dashboard-prefs";
import { dashboardRange } from "@/lib/date-range";
import { addDays, dateKey, fmtDate, safeZone, todayIn, zonedToUtc } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { workload } from "@/lib/metrics";
import { can, canVisit, isClient } from "@/lib/permissions";
import { projectRows } from "@/lib/project-rows";
import { groupSprints } from "@/lib/sprint-groups";
import { createClient } from "@/lib/supabase/server";
import type { Activity, Bug, ClientMilestone, ClientRequest, ClientTask, Meeting, ProgressRow, Sprint, StatusEvent, Task } from "@/lib/types";

export const metadata = { title: "Dashboard" };

const RESOLVED = ["verified", "closed"];

function greeting(zone: string) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

const More = ({ href, children = "View all" }: { href: string; children?: ReactNode }) => <Link href={href} className={textLink}>{children}</Link>;

export default async function Overview({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ period?: string; project?: string; from?: string; to?: string }> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const db = await createClient();
  // Everything that does not depend on another answer is asked for at once.
  const [ctx, [preferences, progressRes, allBugs, meetingsData, allTasks, sprintsRes]] = await withWorkspace(workspaceId, () => Promise.all([
    db.from("dashboard_preferences").select("layout").eq("workspace_id", workspaceId).maybeSingle(),
    db.rpc("project_progress", { p_workspace: workspaceId }),
    fetchAll<Bug>(() => db.from("bugs").select("*").eq("workspace_id", workspaceId)),
    db.from("meetings").select("*", { count: "exact" }).eq("workspace_id", workspaceId).eq("status", "scheduled").gte("ends_at", new Date().toISOString()).order("starts_at").limit(40)
      .then(async (res) => {
        const ids = unwrap<Meeting[]>(res).map((m) => m.id);
        const people = ids.length ? unwrap<{ meeting_id: string; user_id: string }[]>(await db.from("meeting_participants").select("meeting_id, user_id").in("meeting_id", ids)) : [];
        return { res, people };
      }),
    // Row Level Security returns no tasks or sprints to clients.
    fetchAll<Task>(() => db.from("tasks").select("*").eq("workspace_id", workspaceId)),
    db.from("sprints").select("*").eq("workspace_id", workspaceId).eq("status", "active").order("end_date"),
  ]));
  const base = `/w/${workspaceId}`;
  const zone = safeZone(ctx.profile.timezone);
  const today = todayIn(zone);
  // Preferences are the viewer's own row; before the database update this simply returns nothing.
  const layout = (preferences.data?.layout ?? {}) as DashboardLayout;
  const range = dashboardRange(query, layout.range, today);
  const { since, until, previous } = range;
  const periodLabel = range.period ? `last ${range.period} days` : `${fmtDate(since)} – ${fmtDate(until)}`;
  const chosen = isUuid(query.project) ? ctx.projects.find((p) => p.id === query.project) : undefined;
  const client = isClient(ctx);
  const manager = !client && can(ctx, "reports.team");
  const qa = !client && !manager && ctx.role === "qa";
  const scoped = <T extends { project_id: string | null }>(rows: T[]) => (chosen ? rows.filter((r) => r.project_id === chosen.id) : rows);
  const between = (value: string | null, a: string, b: string) => !!value && dateKey(value, zone) >= a && dateKey(value, zone) <= b;
  const inPeriod = (value: string | null) => between(value, since, until);
  const inPrevious = (value: string | null) => between(value, previous.since, previous.until);
  const compare = (now: number, before: number) => (before === 0 && now === 0 ? "in period" : `${now - before >= 0 ? "+" : ""}${now - before} vs previous ${range.days} days`);
  const activityRange = <T extends { gte: (c: string, v: string) => T; lt: (c: string, v: string) => T }>(q: T) => q.gte("created_at", zonedToUtc(since, "00:00", zone)).lt("created_at", zonedToUtc(addDays(until, 1), "00:00", zone));

  const meetingsRes = meetingsData.res;
  const progress = unwrap<ProgressRow[]>(progressRes);
  const bugs = scoped(allBugs).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const upcoming = scoped(unwrap<Meeting[]>(meetingsRes));
  const meetingCount = chosen ? upcoming.length : meetingsRes.count ?? upcoming.length;
  const meetings = upcoming.slice(0, 5);
  const participants = meetingsData.people;
  const names = Object.fromEntries(ctx.members.map((m) => [m.user_id, m.name]));
  const projectNames = Object.fromEntries(ctx.projects.map((p) => [p.id, p.name]));
  const people = Object.fromEntries(meetings.map((m) => [m.id, participants.filter((p) => p.meeting_id === m.id).map((p) => names[p.user_id]).filter(Boolean)]));
  const openBugs = bugs.filter((b) => !BUG_DONE.includes(b.status));
  const projects = chosen ? [chosen] : ctx.projects.filter((p) => p.status !== "archived");
  const running = projects.filter((p) => p.status !== "completed" && p.status !== "archived");

  const tasks = client ? [] : scoped(allTasks);
  const pending = tasks.filter((t) => t.status !== "done");
  const overdue = (list: Task[]) => list.filter((t) => t.due_date && t.due_date < today);

  const rows = projectRows(projects, ctx.members, progress, bugs, client ? null : tasks, today);

  /** Requests still waiting for an answer or for the work. Before the database update there are none. */
  async function openRequests() {
    const result = await db.from("client_requests").select("*").eq("workspace_id", workspaceId).in("status", ["pending", "under_review", "approved"]).order("created_at", { ascending: false }).limit(50);
    return scoped((result.data ?? []) as ClientRequest[]);
  }

  let sprints: SprintSummary[] = [];
  if (client) {
    sprints = running.flatMap((p) => {
      const r = progress.find((x) => x.project_id === p.id);
      return r?.sprint_name && r.sprint_end ? [{ id: p.id, project_id: p.id, name: r.sprint_name, status: "active" as const, start_date: "", end_date: r.sprint_end, total: r.sprint_total, done: r.sprint_done }] : [];
    });
  } else {
    // A sprint across several projects is one line, counted from the parts in view.
    const active = groupSprints(scoped(unwrap<Sprint[]>(sprintsRes)));
    sprints = active.map((s) => {
      const ids = new Set(s.parts.map((p) => p.id));
      const own = tasks.filter((t) => ids.has(t.sprint_id ?? ""));
      return { ...s, project_ids: s.parts.map((p) => p.project_id), total: own.length, done: own.filter((t) => t.status === "done").length };
    });
  }

  const first = ctx.profile.full_name.split(" ")[0] || "there";
  const header = (
    <>
      <div className="mb-3">
        <h1 className="text-[21px] leading-7 font-semibold tracking-tight">{greeting(zone)}, {first}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          <span>{ctx.workspace.name}{chosen && ` · ${chosen.name}`}</span><span aria-hidden>·</span><span>{optionOf(ROLES, ctx.role).label}</span><span aria-hidden>·</span><span>{fmtDate(today)}</span>
        </p>
      </div>
      <DashboardControls range={range} project={chosen?.id ?? ""} layout={layout} />
      {range.rejected && <div className="mb-3"><Notice tone="warning">That date range is not valid, so the last 30 days are shown.</Notice></div>}
      <p className="mb-3 text-xs text-muted">Figures marked “in period” and the activity lists cover {periodLabel}. Everything else shows the current state.</p>
    </>
  );

  const meetingCard = <Card title="Upcoming meetings" flush actions={<More href={`${base}/calendar`}>Calendar</More>}><MeetingLines meetings={meetings} base={base} zone={zone} projects={projectNames} people={people} /></Card>;
  const sprintCard = <Card title={sprints.length > 1 ? "Active sprints" : "Current sprint"} flush actions={!client && <More href={`${base}/sprints`}>All sprints</More>}><SprintLines sprints={sprints.slice(0, 4)} base={base} projects={projectNames} linkProject={client} /></Card>;
  const bugList = (list: Bug[], empty: string) => <BugLines bugs={list.slice(0, 6)} base={base} empty={empty} names={client ? undefined : names} projects={projectNames} forClient={client} />;

  if (client) {
    const history = unwrap<(StatusEvent & { bugs: { id: string; key: string; title: string; project_id: string } })[]>(
      await db.from("bug_status_history").select("*, bugs!inner(id, key, title, project_id)").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(200))
      .filter((h) => (!chosen || h.bugs.project_id === chosen.id) && inPeriod(h.created_at)).slice(0, 8);
    const shared = (await Promise.all(running.slice(0, 4).map(async (p) => ({ project: p, tasks: unwrap<ClientTask[]>(await db.rpc("client_tasks", { p_project: p.id })) })))).filter((s) => s.tasks.length);
    const mine = bugs.filter((b) => b.reporter_id === ctx.userId);
    const asked = await openRequests();
    const flow = workflow(ctx.workspace.settings.workflow);
    const milestones = (await Promise.all(running.slice(0, 6).map(async (p) => (((await db.rpc("client_milestones", { p_project: p.id })).data ?? []) as ClientMilestone[]).map((m) => ({ ...m, project: p.name }))))).flat();
    const widgets: Widget[] = [
      { id: "metrics", title: "Summary figures", span: 3, node: <Metrics items={[
        { label: "Shared projects", value: running.length, href: `${base}/projects`, icon: FolderKanban },
        { label: "Your open reports", value: mine.filter((b) => !BUG_DONE.includes(b.status)).length, href: `${base}/bugs`, icon: BugIcon },
        { label: "Resolved reports", value: mine.filter((b) => RESOLVED.includes(b.status) && inPeriod(b.closed_at ?? b.resolved_at)).length, hint: "in period", icon: CheckCircle2 },
        { label: "Upcoming meetings", value: meetingCount, href: `${base}/calendar?view=agenda`, icon: CalendarDays },
      ]} /> },
      { id: "projects", title: "Projects", span: 2, node: <ProjectOverview rows={rows} /> },
      { id: "sprint", title: "Current sprint", span: 1, node: sprintCard },
      { id: "requests", title: "Your requests", span: 3, node: <Card title="Your requests" flush actions={<More href={`${base}/requests`} />}><RequestLines rows={asked} empty="You have no open requests" /></Card> },
      { id: "shared", title: "Work shared with you", span: 2, node: (
        <Card title="Work shared with you" flush>
          {shared.length === 0 ? <Empty compact title="Nothing has been shared yet" /> : shared.map((s) => (
            <div key={s.project.id} className="border-b border-line last:border-0">
              <p className="px-4 pt-3 pb-1.5 text-xs font-semibold"><Link href={`${base}/projects/${s.project.id}`} className="hover:text-accent-text">{s.project.name}</Link></p>
              <ClientTaskList rows={s.tasks.slice(0, 6)} />
            </div>
          ))}
        </Card>
      ) },
      { id: "meetings", title: "Upcoming meetings", span: 1, node: meetingCard },
      { id: "milestones", title: "Milestones", span: 2, node: <ClientMilestones rows={milestones} /> },
      { id: "updates", title: "Updates in period", span: 1, node: (
        <Card title="Updates in period" flush>
          {history.length === 0 ? <Empty compact title="No updates in this period" /> : (
            <ul className="divide-y divide-line">{history.map((h) => (
              <li key={h.id} className="px-4 py-2.5"><Link href={`${base}/bugs/${h.bugs.id}`} className="block truncate text-[13px] font-medium hover:text-accent-text">{h.bugs.title}</Link>
                <p className="text-[11px] text-faint">{h.bugs.key} moved to {optionOf(flow.bugStatuses, h.to_status).label} · {fmtDate(h.created_at, zone)}</p></li>
            ))}</ul>
          )}
        </Card>
      ) },
      { id: "reports", title: "Your reports", span: 2, node: <Card title="Your reports" flush actions={<More href={`${base}/bugs`} />}>{bugList(mine, "You have not reported anything yet")}</Card> },
    ];
    return <>{header}<DashboardGrid widgets={widgets} layout={layout} /></>;
  }

  const asked = canVisit(ctx, "requests") ? await openRequests() : [];
  const flow = workflow(ctx.workspace.settings.workflow, chosen?.settings);
  const mine = pending.filter((t) => t.assignee_id === ctx.userId);
  const myBugs = openBugs.filter((b) => b.assignee_id === ctx.userId);
  const completed = tasks.filter((t) => inPeriod(t.completed_at)), completedBefore = tasks.filter((t) => inPrevious(t.completed_at));
  const resolved = bugs.filter((b) => RESOLVED.includes(b.status) && inPeriod(b.closed_at ?? b.resolved_at));
  const toVerify = openBugs.filter((b) => b.status === "ready_for_qa");
  const reopened = openBugs.filter((b) => b.status === "reopened");
  const severe = openBugs.filter((b) => ["critical", "major"].includes(b.severity));
  const testing = pending.filter((t) => t.status === "qa_testing");
  const events = db.from("activity_logs").select("*").eq("workspace_id", workspaceId);
  const activity = scoped(unwrap<Activity[]>(await activityRange(manager || qa ? events : events.eq("actor_id", ctx.userId)).order("created_at", { ascending: false }).limit(chosen ? 200 : 12))).slice(0, 12);
  const soon = addDays(today, 14);
  const deadlines = [
    ...(manager ? pending : mine).filter((t) => t.due_date && t.due_date >= today && t.due_date <= soon).map((t) => ({ id: t.id, date: t.due_date!, title: t.title, meta: `${t.key} · task`, href: `${base}/tasks/${t.id}` })),
    ...sprints.filter((s) => s.end_date <= soon).map((s) => ({ id: s.id, date: s.end_date, title: s.name, meta: `${(s.project_ids ?? [s.project_id]).map((id) => projectNames[id]).join(", ")} · sprint ends`, href: `${base}/sprints/${s.id}` })),
    ...running.filter((p) => p.deadline && p.deadline >= today && p.deadline <= soon).map((p) => ({ id: p.id, date: p.deadline!, title: p.name, meta: "Project deadline", href: `${base}/projects/${p.id}` })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 7);

  const distribution = (
    <Card title="Tasks by status" actions={<More href={`${base}/board`}>Board</More>}>
      <BarList empty="No tasks yet" items={flow.taskStatuses.map((s) => ({ label: s.label, tone: s.tone, count: tasks.filter((t) => t.status === s.value).length, href: `${base}/tasks` }))} />
    </Card>
  );
  const deadlineCard = (
    <Card title="Due in the next 14 days" flush>
      {deadlines.length === 0 ? <Empty compact icon={CalendarDays} title="No upcoming deadlines" /> : (
        <ul className="divide-y divide-line">{deadlines.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-hover">
            <div className="min-w-0"><Link href={d.href} scroll={false} className="block truncate text-[13px] font-medium hover:text-accent-text">{d.title}</Link><p className="truncate text-[11px] text-faint">{d.meta}</p></div>
            <span className="shrink-0 text-xs text-muted">{d.date === today ? "Today" : fmtDate(d.date).replace(/ \d{4}$/, "")}</span>
          </li>
        ))}</ul>
      )}
    </Card>
  );
  const activityCard = <Card title={manager || qa ? "Activity in period" : "My activity in period"} flush actions={<More href={`${base}/activity?from=${since}&to=${until}`} />}><ActivityList items={activity} empty="No activity in this period" /></Card>;
  const severity = (
    <Card title="Open bugs by severity" actions={<More href={`${base}/bugs`}>Bug tracker</More>}>
      <BarList empty="No open bugs" items={flow.severities.map((s) => ({ label: s.label, tone: s.tone, count: openBugs.filter((b) => b.severity === s.value).length, href: `${base}/bugs` }))} />
    </Card>
  );

  const metrics: Metric[] = manager ? [
    { label: "Total projects", value: projects.length, hint: `${projects.filter((p) => p.status === "completed").length} completed`, href: `${base}/projects`, icon: FolderKanban },
    { label: "Active projects", value: projects.filter((p) => p.status === "active").length, href: `${base}/projects`, icon: CircleDot },
    { label: "Total tasks", value: tasks.length, href: `${base}/tasks`, icon: ListTodo },
    { label: "Open tasks", value: pending.length, hint: `${mine.length} assigned to you`, href: `${base}/tasks`, icon: ListTodo },
    { label: "Completed tasks", value: completed.length, hint: compare(completed.length, completedBefore.length), href: `${base}/tasks?scope=done`, icon: CheckCircle2 },
    { label: "Overdue tasks", value: overdue(pending).length, tone: overdue(pending).length ? "danger" : undefined, href: `${base}/tasks?scope=overdue`, icon: AlertTriangle },
    { label: "Open bugs", value: openBugs.length, hint: `${openBugs.filter((b) => b.severity === "critical").length} critical`, tone: openBugs.some((b) => b.severity === "critical") ? "danger" : undefined, href: `${base}/bugs`, icon: BugIcon },
    { label: "Resolved bugs", value: resolved.length, hint: "verified or closed in period", icon: CheckCircle2 },
    { label: "Active sprints", value: sprints.length, href: `${base}/sprints`, icon: Timer },
    { label: "Upcoming meetings", value: meetingCount, href: `${base}/meetings`, icon: Video },
  ] : qa ? [
    { label: "Ready for QA", value: toVerify.length, tone: toVerify.length ? "warning" : undefined, href: `${base}/bugs?scope=verify`, icon: CircleDot },
    { label: "Reopened bugs", value: reopened.length, tone: reopened.length ? "danger" : undefined, href: `${base}/bugs`, icon: AlertTriangle },
    { label: "Open critical & major", value: severe.length, href: `${base}/bugs`, icon: BugIcon },
    { label: "Tasks in QA testing", value: testing.length, href: `${base}/board`, icon: ListTodo },
    { label: "My open tasks", value: mine.length, hint: `${overdue(mine).length} overdue`, href: `${base}/tasks?scope=mine`, icon: ListTodo },
    { label: "Resolved bugs", value: resolved.length, hint: "verified or closed in period", icon: CheckCircle2 },
  ] : [
    { label: "My open tasks", value: mine.length, href: `${base}/tasks?scope=mine`, icon: ListTodo },
    { label: "In progress", value: mine.filter((t) => t.status === "in_progress").length, icon: CircleDot },
    { label: "Awaiting review", value: mine.filter((t) => t.status === "in_review").length, icon: CircleDot },
    { label: "My overdue tasks", value: overdue(mine).length, tone: overdue(mine).length ? "danger" : undefined, href: `${base}/tasks?scope=overdue`, icon: AlertTriangle },
    { label: "Bugs assigned to me", value: myBugs.length, hint: `${myBugs.filter((b) => b.severity === "critical").length} critical`, href: `${base}/bugs?scope=mine`, icon: BugIcon },
    { label: "Completed by me", value: completed.filter((t) => t.assignee_id === ctx.userId).length, hint: compare(completed.filter((t) => t.assignee_id === ctx.userId).length, completedBefore.filter((t) => t.assignee_id === ctx.userId).length), icon: CheckCircle2 },
  ];

  const metricStrip: Widget = { id: "metrics", title: "Summary figures", span: 3, node: <Metrics items={metrics} /> };
  const w = (id: string, title: string, span: 1 | 2 | 3, node: ReactNode): Widget => ({ id, title, span, node });
  const widgets: Widget[] = manager ? [
    metricStrip,
    ...(asked.length ? [w("requests", "Client requests", 3, <Card title={`Client requests waiting (${asked.length})`} flush actions={<More href={`${base}/requests`} />}><RequestLines rows={asked.slice(0, 5)} empty="Nothing is waiting" /></Card>)] : []),
    w("projects", "Projects", 2, <ProjectOverview rows={rows} />),
    w("distribution", "Tasks by status", 1, distribution),
    w("tasks", "Tasks", 2, <TaskOverview tasks={tasks} since={since} until={until} />),
    w("sprint", "Current sprint", 1, sprintCard),
    w("bugs", "Critical and recent bugs", 2, <Card title="Critical and recently updated bugs" flush actions={<More href={`${base}/bugs`} />}>{bugList([...openBugs].sort((a, b) => Number(b.severity === "critical") - Number(a.severity === "critical")), "No open bugs")}</Card>),
    w("severity", "Open bugs by severity", 1, severity),
    w("workload", "Team workload", 2, <Chart title="Team workload (open items)" kind="bars" xKey="name" xLabel="Person" series={[{ key: "tasks", label: "Tasks" }, { key: "bugs", label: "Bugs" }]} data={workload(ctx.members.filter((m) => m.role !== "client"), pending, openBugs)} empty="No assigned open work" />),
    w("verification", "Awaiting verification", 1, <Card title={`Awaiting verification (${toVerify.length})`} flush>{bugList(toVerify, "Nothing is waiting for verification")}</Card>),
    w("activity", "Activity", 2, activityCard),
    w("meetings", "Upcoming meetings", 1, meetingCard),
    w("deadlines", "Upcoming deadlines", 1, deadlineCard),
  ] : qa ? [
    metricStrip,
    w("verification", "Verification queue", 2, <Card title={`Verification queue (${toVerify.length})`} flush actions={<More href={`${base}/bugs?scope=verify`} />}>{bugList(toVerify, "Nothing is waiting for verification")}</Card>),
    w("severity", "Open bugs by severity", 1, severity),
    w("severe", "Critical and major bugs", 2, <Card title="Critical and major open bugs" flush>{bugList(severe, "No critical or major bugs open")}</Card>),
    w("sprint", "Current sprint", 1, sprintCard),
    w("reopened", "Reopened bugs", 2, <Card title={`Reopened (${reopened.length})`} flush>{bugList(reopened, "No reopened bugs")}</Card>),
    w("meetings", "Upcoming meetings", 1, meetingCard),
    w("testing", "Tasks in QA testing", 2, <section><h2 className="mb-2 text-sm font-semibold">Tasks in QA testing</h2><TaskTable compact tasks={testing} pageSize={6} empty={<Empty compact title="No tasks in QA testing" />} /></section>),
    w("deadlines", "Upcoming deadlines", 1, deadlineCard),
    w("tasks", "My tasks", 2, <TaskOverview tasks={tasks} since={since} until={until} title="My tasks" />),
    w("activity", "Activity", 1, activityCard),
    w("recent", "Recently updated bugs", 3, <Card title="Recently updated bugs" flush actions={<More href={`${base}/bugs`} />}>{bugList(bugs, "No bugs yet")}</Card>),
  ] : [
    metricStrip,
    w("tasks", "My work", 2, <TaskOverview tasks={tasks} since={since} until={until} title="My work" />),
    w("sprint", "Current sprint", 1, sprintCard),
    w("bugs", "Bugs assigned to me", 2, <Card title={`Bugs assigned to me (${myBugs.length})`} flush actions={<More href={`${base}/bugs?scope=mine`} />}>{bugList(myBugs, "No open bugs assigned to you")}</Card>),
    w("deadlines", "Upcoming deadlines", 1, deadlineCard),
    w("recent", "My recently updated tasks", 2, <section><h2 className="mb-2 text-sm font-semibold">Recently updated tasks of mine</h2><TaskTable compact keepOrder tasks={tasks.filter((t) => t.assignee_id === ctx.userId).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 5)} pageSize={5} empty={<Empty compact title="Nothing yet" />} /></section>),
    w("meetings", "Upcoming meetings", 1, meetingCard),
    w("projects", "Projects", 2, <ProjectOverview rows={rows} />),
    w("distribution", "Tasks by status", 1, distribution),
    w("activity", "My activity", 3, activityCard),
  ];

  return <>{header}<DashboardGrid widgets={widgets} layout={layout} /></>;
}
