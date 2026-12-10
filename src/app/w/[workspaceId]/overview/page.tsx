import { AlertTriangle, Bug as BugIcon, CalendarDays, CheckCircle2, CircleDot, FolderKanban, ListTodo, Timer, Video } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chart } from "@/components/charts";
import { DashboardControls, ProjectOverview, TaskOverview } from "@/components/features/dashboard";
import { DashboardGrid, type Widget } from "@/components/features/dashboard-layout";
import { ClientActions, FollowUps, GettingStarted, MoreDetail, QuickActions, type Step } from "@/components/features/home";
import { ClientMilestones, RequestLines } from "@/components/features/glance";
import { ActivityList } from "@/components/features/discussion";
import { Board, TaskCards } from "@/components/features/tasks";
import { AttentionList, BugLines, CountLines, MeetingLines, NextStep, ProjectProgress, SimpleLines, SprintLines, type SprintSummary } from "@/components/lists";
import { BarList, buttonClass, Card, Empty, Metrics, Notice, Progress, textLink, type Metric } from "@/components/ui";
import { awaitingApproval, clientAttention, teamAttention } from "@/lib/attention";
import { BUG_DONE, ROLES, optionOf, workflow } from "@/lib/constants";
import { fetchAll, unwrap, withWorkspace } from "@/lib/data";
import type { DashboardLayout } from "@/lib/dashboard-prefs";
import { dashboardRange } from "@/lib/date-range";
import { addDays, dateKey, fmtDate, percent, safeZone, todayIn, zonedToUtc } from "@/lib/format";
import { bugResolution, byStage, openInvitations, projectHealth, recentlyFinished, testSummary } from "@/lib/home";
import { isUuid } from "@/lib/ids";
import { workload } from "@/lib/metrics";
import { can, canReviewMeetingRequest, canVisit, isClient } from "@/lib/permissions";
import { projectRows } from "@/lib/project-rows";
import { groupSprints } from "@/lib/sprint-groups";
import { createClient } from "@/lib/supabase/server";
import { homeTasks, soonest } from "@/lib/task-scope";
import type { ActionItem, Activity, Bug, ClientMilestone, ClientRequest, ClientTask, Meeting, MeetingRequest, ProgressRow, Sprint, StatusEvent, Task, TestCase } from "@/lib/types";

export const metadata = { title: "Home" };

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
  const [ctx, [preferences, progressRes, allBugs, meetingsRes, allTasks, sprintsRes]] = await withWorkspace(workspaceId, () => Promise.all([
    db.from("dashboard_preferences").select("layout").eq("workspace_id", workspaceId).maybeSingle(),
    db.rpc("project_progress", { p_workspace: workspaceId }),
    // Only what Home shows or counts: the long text of a report is not downloaded for a summary.
    fetchAll<Bug>(() => db.from("bugs").select("id, project_id, key, title, status, severity, assignee_id, reporter_id, awaiting_reporter, updated_at, closed_at, resolved_at").eq("workspace_id", workspaceId)),
    db.from("meetings").select("*, meeting_participants(meeting_id, user_id)", { count: "exact" }).eq("workspace_id", workspaceId).eq("status", "scheduled").gte("ends_at", new Date().toISOString()).order("starts_at").limit(40),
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

  type Invited = { meeting_id: string; user_id: string };
  const found = unwrap<(Meeting & { meeting_participants: Invited[] })[]>(meetingsRes);
  // The invitees came with the meetings; they are kept apart from here on.
  const everyUpcoming: Meeting[] = found.map((row) => { const meeting: Meeting & { meeting_participants?: Invited[] } = { ...row }; delete meeting.meeting_participants; return meeting; });
  const participants = found.flatMap((row) => row.meeting_participants);
  const progress = unwrap<ProgressRow[]>(progressRes);
  const bugs = scoped(allBugs).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const upcoming = scoped(everyUpcoming);
  const meetingCount = chosen ? upcoming.length : meetingsRes.count ?? upcoming.length;
  const meetings = upcoming.slice(0, 5);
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
    return (result.data ?? []) as ClientRequest[];
  }

  // The top of Home is about the viewer, whatever the filters under "More detail" say.
  const myMeetings = everyUpcoming.filter((m) => m.organizer_id === ctx.userId || participants.some((p) => p.meeting_id === m.id && p.user_id === ctx.userId));
  const meetingsToday = myMeetings.filter((m) => dateKey(m.starts_at, zone) === today);
  const openProjects = ctx.projects.filter((p) => p.status !== "completed" && p.status !== "archived");

  let sprints: SprintSummary[] = [];
  if (client) {
    sprints = running.flatMap((p) => {
      const r = progress.find((x) => x.project_id === p.id);
      return r?.sprint_name && r.sprint_end ? [{ id: p.id, project_id: p.id, name: r.sprint_name, status: "active" as const, start_date: "", end_date: r.sprint_end, total: r.sprint_total, done: r.sprint_done }] : [];
    });
  }
  // A sprint across several projects is one line, counted from the parts in view.
  const sprintLines = (rows: Sprint[], list: Task[]): SprintSummary[] => groupSprints(rows).map((s) => {
    const ids = new Set(s.parts.map((p) => p.id));
    const own = list.filter((t) => ids.has(t.sprint_id ?? ""));
    return { ...s, project_ids: s.parts.map((p) => p.project_id), total: own.length, done: own.filter((t) => t.status === "done").length };
  });
  if (!client) sprints = sprintLines(scoped(unwrap<Sprint[]>(sprintsRes)), tasks);

  const first = ctx.profile.full_name.split(" ")[0] || "there";
  const header = (
    <div className="mb-3">
      <h1 className="text-title font-semibold tracking-tight">{greeting(zone)}, {first}</h1>
      <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
        <span>{ctx.workspace.name}</span><span aria-hidden>·</span><span>{optionOf(ROLES, ctx.role).label}</span><span aria-hidden>·</span><span>{fmtDate(today)}</span>
      </p>
    </div>
  );
  const filtered = !!(query.period || query.project || query.from);
  const filters = (
    <>
      <DashboardControls range={range} project={chosen?.id ?? ""} layout={layout} />
      {range.rejected && <div className="mb-3"><Notice tone="warning">That date range is not valid, so the last 30 days are shown.</Notice></div>}
      <p className="mb-3 text-xs text-muted">Figures marked “in period” and the activity lists cover {periodLabel}. Everything else shows the current state.</p>
    </>
  );
  const myMeetingCard = <Card title="Your upcoming meetings" flush actions={<More href={`${base}/meetings?view=calendar`}>Calendar</More>}><MeetingLines meetings={myMeetings.slice(0, 5)} base={base} zone={zone} projects={projectNames} /></Card>;
  const progressRows = projectRows(openProjects, ctx.members, progress, allBugs, client ? null : allTasks, today).map((r) => ({ id: r.id, name: r.name, done: r.done, total: r.total, due: r.due }));

  const meetingCard = <Card title="Upcoming meetings" flush actions={<More href={`${base}/meetings?view=calendar`}>Calendar</More>}><MeetingLines meetings={meetings} base={base} zone={zone} projects={projectNames} people={people} /></Card>;
  const sprintCard = <Card title={sprints.length > 1 ? "Active sprints" : "Current sprint"} flush actions={!client && <More href={`${base}/sprints`}>All sprints</More>}><SprintLines sprints={sprints.slice(0, 4)} base={base} projects={projectNames} linkProject={client} /></Card>;
  const bugList = (list: Bug[], empty: string) => <BugLines bugs={list.slice(0, 6)} base={base} empty={empty} names={client ? undefined : names} projects={projectNames} forClient={client} />;

  if (client) {
    const [historyRes, everyShared, reviews, replies, everyRequest, milestoneLists] = await Promise.all([
      db.from("bug_status_history").select("*, bugs!inner(id, key, title, project_id)").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(200),
      Promise.all(openProjects.slice(0, 12).map(async (p) => ({ project: p, tasks: unwrap<ClientTask[]>(await db.rpc("client_tasks", { p_project: p.id })) }))),
      db.from("work_reviews").select("task_id, verdict, created_at").eq("workspace_id", workspaceId).eq("reviewer_id", ctx.userId),
      db.from("notifications").select("title, link").eq("workspace_id", workspaceId).eq("user_id", ctx.userId).eq("type", "client_request_update").is("read_at", null).order("created_at", { ascending: false }).limit(20),
      openRequests(),
      Promise.all(openProjects.slice(0, 6).map(async (p) => (((await db.rpc("client_milestones", { p_project: p.id })).data ?? []) as ClientMilestone[]).map((m) => ({ ...m, project: p.name, project_id: p.id })))),
    ]);
    const history = unwrap<(StatusEvent & { bugs: { id: string; key: string; title: string; project_id: string } })[]>(historyRes)
      .filter((h) => (!chosen || h.bugs.project_id === chosen.id) && inPeriod(h.created_at)).slice(0, 8);
    const shared = everyShared.filter((s) => s.tasks.length && (!chosen || s.project.id === chosen.id)).slice(0, 4);
    const approvals = awaitingApproval(everyShared.flatMap((s) => s.tasks.map((t) => ({ ...t, project: s.project.name }))), reviews.data ?? [], today);
    const reported = allBugs.filter((b) => b.reporter_id === ctx.userId).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const items = clientAttention({ base, userId: ctx.userId, approvals, bugs: allBugs, replies: replies.data ?? [], meetingsToday });
    const flow = workflow(ctx.workspace.settings.workflow);
    const everyMilestone = milestoneLists.flat();
    const milestones = everyMilestone.filter((m) => !chosen || m.project_id === chosen.id);
    // What is still ahead comes first, soonest at the top.
    const ahead = [...everyMilestone].sort((a, b) => Number(a.status === "completed") - Number(b.status === "completed") || (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
    // Anything still waiting for an answer is listed above, so it is not repeated here.
    const waiting = new Set(approvals.map((t) => t.id));
    const finished = recentlyFinished(everyShared.flatMap((s) => s.tasks.map((t) => ({ ...t, project: s.project.name }))), addDays(today, -30)).filter((t) => !waiting.has(t.id)).slice(0, 5);
    const widgets: Widget[] = [
      { id: "metrics", title: "Summary figures", span: 3, node: <Metrics items={[
        { label: "Shared projects", value: running.length, href: `${base}/projects`, icon: FolderKanban },
        { label: "Your open reports", value: reported.filter((b) => !BUG_DONE.includes(b.status)).length, href: `${base}/bugs`, icon: BugIcon },
        { label: "Resolved reports", value: reported.filter((b) => RESOLVED.includes(b.status) && inPeriod(b.closed_at ?? b.resolved_at)).length, hint: "in period", icon: CheckCircle2 },
        { label: "Upcoming meetings", value: meetingCount, href: `${base}/meetings?view=calendar&mode=agenda`, icon: CalendarDays },
      ]} /> },
      { id: "projects", title: "Projects", span: 2, node: <ProjectOverview rows={rows} /> },
      { id: "sprint", title: "Current sprint", span: 1, node: sprintCard },
      { id: "shared", title: "Work shared with you", span: 2, node: (
        <Card title="Work shared with you" flush>
          {shared.length === 0 ? <Empty compact title="Nothing has been shared yet" /> : shared.map((s) => (
            <div key={s.project.id} className="border-b border-line last:border-0">
              <p className="px-4 pt-3 pb-1.5 text-xs font-semibold"><Link href={`${base}/projects/${s.project.id}`} className="hover:text-accent-text">{s.project.name}</Link></p>
              <div className="px-4 pb-3"><BarList items={byStage(s.tasks, flow.taskStatuses, `${base}/projects/${s.project.id}?tab=work`)} /></div>
            </div>
          ))}
        </Card>
      ) },
      { id: "milestones", title: "Milestones", span: 2, node: <ClientMilestones rows={milestones} /> },
      { id: "updates", title: "Updates in period", span: 1, node: (
        <Card title="Updates in period" flush>
          {history.length === 0 ? <Empty compact title="No updates in this period" /> : (
            <ul className="divide-y divide-line">{history.map((h) => (
              <li key={h.id} className="px-4 py-2.5"><Link href={`${base}/bugs/${h.bugs.id}`} className="block truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{h.bugs.title}</Link>
                <p className="text-xs text-faint">{h.bugs.key} moved to {optionOf(flow.bugStatuses, h.to_status).label} · {fmtDate(h.created_at, zone)}</p></li>
            ))}</ul>
          )}
        </Card>
      ) },
    ];
    return (
      <>
        {header}
        <ClientActions />
        <NextStep item={items[0]} calm="Nothing needs you right now. You will be told when something does." />
        <AttentionList items={items.slice(1)} />
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          {approvals.length > 0 && (
            <div id="approvals" className="min-w-0 xl:col-span-2">
              <Card title={`Waiting for your OK (${approvals.length})`} description="Finished work. Have a look, then accept it or say what should change." flush>
                <ul className="divide-y divide-line">
                  {approvals.slice(0, 10).map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                      <div className="min-w-0 flex-1 basis-48"><p className="text-sm font-medium break-words">{t.title}</p><p className="text-xs text-faint">{t.project} · finished {fmtDate(t.completed_at!, zone)}</p></div>
                      <Link href={`${base}/shared/${t.id}`} className={buttonClass("secondary", true)}>Review</Link>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          )}
          <Card title="How your projects are going" flush actions={<More href={`${base}/projects`} />}><ProjectProgress rows={progressRows} base={base} empty="No project has been shared with you yet" /></Card>
          {myMeetingCard}
          {ahead.length > 0 && <ClientMilestones rows={ahead.slice(0, 5)} />}
          {finished.length > 0 && <Card title="Recently finished" flush><SimpleLines empty="" rows={finished.map((t) => ({ id: t.id, title: t.title, meta: `${t.project} · finished ${fmtDate(t.completed_at!, zone)}`, href: `${base}/shared/${t.id}` }))} /></Card>}
          <Card title="Your requests" flush actions={<More href={`${base}/requests`} />}><RequestLines rows={everyRequest.slice(0, 5)} empty="You have no open requests" /></Card>
          <Card title="Problems you reported" flush actions={<More href={`${base}/bugs`} />}>{bugList(reported, "You have not reported anything")}</Card>
        </div>
        <MoreDetail open={filtered}>{filters}<DashboardGrid widgets={widgets} layout={layout} /></MoreDetail>
      </>
    );
  }

  const manages = manager && can(ctx, "client_request.review");
  const admin = can(ctx, "project.create") && can(ctx, "workspace.manage_members");
  const events = () => db.from("activity_logs").select("*").eq("workspace_id", workspaceId);
  const manageMembers = can(ctx, "workspace.manage_members");
  const [everyRequest, followUpsRes, reviewsRes, meetingRequestsRes, invitesRes, activityRes, latestRes, testsRes] = await Promise.all([
    canVisit(ctx, "requests") ? openRequests() : [],
    db.from("action_items").select("*, meetings(title)").eq("workspace_id", workspaceId).eq("assignee_id", ctx.userId).eq("status", "open").order("due_date", { ascending: true, nullsFirst: false }),
    manages ? db.from("work_reviews").select("task_id, verdict, created_at").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(300) : null,
    manager ? db.from("meeting_requests").select("id, project_id, title").eq("workspace_id", workspaceId).eq("status", "pending").limit(50) : null,
    manageMembers ? db.from("workspace_invitations").select("id, email, role, accepted_at, revoked_at, expires_at").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(100) : null,
    activityRange(manager || qa ? events() : events().eq("actor_id", ctx.userId)).order("created_at", { ascending: false }).limit(chosen ? 200 : 12),
    // The latest on the viewer's projects, whatever period is chosen below.
    events().order("created_at", { ascending: false }).limit(6),
    manager || qa ? db.from("test_cases").select("id, project_id, number, title, last_result, last_run_at, bug_id").eq("workspace_id", workspaceId).is("archived_at", null).order("number").limit(1000) : null,
  ]);
  type Invite = { id: string; email: string; role: string; accepted_at: string | null; revoked_at: string | null; expires_at: string };
  const invites = (invitesRes?.data ?? []) as Invite[];
  const asked = scoped(everyRequest);
  type FollowUp = ActionItem & { meetings?: { title: string } | null };
  const followUpRows = unwrap<FollowUp[]>(followUpsRes);
  const followUpTitles = Object.fromEntries(followUpRows.map((a) => [a.meeting_id, a.meetings?.title ?? "Meeting"]));
  const followUps: ActionItem[] = followUpRows.map((row) => { const item = { ...row }; delete item.meetings; return item; });
  const myTasks = allTasks.filter((t) => t.assignee_id === ctx.userId && t.status !== "done");
  // The board also keeps what was finished lately, so a card moved to Done stays where it was put.
  const myBoard = allTasks.filter((t) => t.assignee_id === ctx.userId && (t.status !== "done" || (!!t.completed_at && t.completed_at.slice(0, 10) >= addDays(today, -14))));
  const everyOpenBug = allBugs.filter((b) => !BUG_DONE.includes(b.status));
  const bugsForMe = everyOpenBug.filter((b) => b.assignee_id === ctx.userId);
  const reportedByMe = everyOpenBug.filter((b) => b.reporter_id === ctx.userId && b.assignee_id !== ctx.userId);
  const attention = teamAttention({
    base, userId: ctx.userId, today, focus: manager ? "manager" : qa ? "tester" : "developer",
    tasks: allTasks, bugs: allBugs, meetingsToday, followUps,
    requests: manages ? everyRequest : [],
    meetingRequests: ((meetingRequestsRes?.data ?? []) as MeetingRequest[]).filter((r) => canReviewMeetingRequest(ctx, r.project_id)),
    reviews: reviewsRes?.data ?? [],
    unstaffed: can(ctx, "project.access_all") && openProjects.length
      ? ctx.members.filter((m) => ["project_manager", "developer", "qa"].includes(m.role) && !ctx.projects.some((p) => p.member_ids.includes(m.user_id))) : [],
  });
  const steps: Step[] = admin ? [
    { kind: "project", label: "Create your first project", hint: "Everything else lives inside one.", done: ctx.projects.length > 0 },
    { kind: "invite", label: "Invite your team or client", hint: "They get an email with a link to join.", done: ctx.members.length > 1 || invites.length > 0 },
    { kind: "task", label: "Add a first task", hint: "Say what needs doing, who does it and by when.", done: allTasks.length > 0 },
  ] : [];
  const flow = workflow(ctx.workspace.settings.workflow, chosen?.settings);
  const mine = pending.filter((t) => t.assignee_id === ctx.userId);
  const myBugs = openBugs.filter((b) => b.assignee_id === ctx.userId);
  const completed = tasks.filter((t) => inPeriod(t.completed_at)), completedBefore = tasks.filter((t) => inPrevious(t.completed_at));
  const resolved = bugs.filter((b) => RESOLVED.includes(b.status) && inPeriod(b.closed_at ?? b.resolved_at));
  const toVerify = openBugs.filter((b) => b.status === "ready_for_qa");
  const reopened = openBugs.filter((b) => b.status === "reopened");
  const severe = openBugs.filter((b) => ["critical", "major"].includes(b.severity));
  const testing = pending.filter((t) => t.status === "qa_testing");
  const activity = scoped(unwrap<Activity[]>(activityRes)).slice(0, 12);
  const soon = addDays(today, 14);
  const deadlinesOf = (list: Task[], lines: SprintSummary[], within: typeof running) => [
    ...list.filter((t) => t.status !== "done" && t.due_date && t.due_date >= today && t.due_date <= soon).map((t) => ({ id: t.id, date: t.due_date!, title: t.title, meta: `${t.key} · task`, href: `${base}/tasks/${t.id}` })),
    ...lines.filter((s) => s.end_date <= soon).map((s) => ({ id: s.id, date: s.end_date, title: s.name, meta: `${(s.project_ids ?? [s.project_id]).map((id) => projectNames[id]).join(", ")} · sprint ends`, href: `${base}/sprints/${s.id}` })),
    ...within.filter((p) => p.deadline && p.deadline >= today && p.deadline <= soon).map((p) => ({ id: p.id, date: p.deadline!, title: p.name, meta: "Project deadline", href: `${base}/projects/${p.id}` })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 7);
  const deadlines = deadlinesOf(manager ? pending : mine, sprints, running);

  const taskTabs = homeTasks(tasks, { userId: ctx.userId, today, since, until, zone });
  const recent = tasks.filter((t) => t.assignee_id === ctx.userId).sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  const distribution = (
    <Card title="Tasks by status" actions={<More href={`${base}/tasks?layout=board`}>Board</More>}>
      <BarList empty="No tasks yet" items={flow.taskStatuses.map((s) => ({ label: s.label, tone: s.tone, count: tasks.filter((t) => t.status === s.value).length, href: `${base}/tasks` }))} />
    </Card>
  );
  const dueCard = (list: typeof deadlines) => (
    <Card title="Due in the next 14 days" flush>
      {list.length === 0 ? <Empty compact icon={CalendarDays} title="No upcoming deadlines" /> : (
        <ul className="divide-y divide-line">{list.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-hover">
            <div className="min-w-0"><Link href={d.href} scroll={false} className="block truncate text-sm font-medium hover:text-accent-text pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">{d.title}</Link><p className="truncate text-xs text-faint">{d.meta}</p></div>
            <span className="shrink-0 text-xs text-muted">{d.date === today ? "Today" : fmtDate(d.date).replace(/ \d{4}$/, "")}</span>
          </li>
        ))}</ul>
      )}
    </Card>
  );
  const deadlineCard = dueCard(deadlines);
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
    { label: "Tasks in QA testing", value: testing.length, href: `${base}/tasks?layout=board`, icon: ListTodo },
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
    w("tasks", "Tasks", 2, <TaskOverview tasks={taskTabs} />),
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
    w("testing", "Tasks in QA testing", 2, <section><h2 className="mb-2 text-sm font-semibold">Tasks in QA testing</h2><TaskCards tasks={soonest(testing, 6)} total={testing.length} more={`${base}/tasks?layout=board`} empty="No tasks in QA testing" /></section>),
    w("deadlines", "Upcoming deadlines", 1, deadlineCard),
    w("tasks", "My tasks", 2, <TaskOverview tasks={taskTabs} title="My tasks" />),
    w("activity", "Activity", 1, activityCard),
    w("recent", "Recently updated bugs", 3, <Card title="Recently updated bugs" flush actions={<More href={`${base}/bugs`} />}>{bugList(bugs, "No bugs yet")}</Card>),
  ] : [
    metricStrip,
    w("tasks", "My tasks", 2, <TaskOverview tasks={taskTabs} title="My tasks" />),
    w("sprint", "Current sprint", 1, sprintCard),
    w("bugs", "Bugs assigned to me", 2, <Card title={`Bugs assigned to me (${myBugs.length})`} flush actions={<More href={`${base}/bugs?scope=mine`} />}>{bugList(myBugs, "No open bugs assigned to you")}</Card>),
    w("deadlines", "Upcoming deadlines", 1, deadlineCard),
    w("recent", "My recently updated tasks", 2, <section><h2 className="mb-2 text-sm font-semibold">Recently updated tasks of mine</h2><TaskCards tasks={recent.slice(0, 4)} total={recent.length} limit={4} keepOrder more={`${base}/tasks?scope=mine`} empty="Nothing yet" /></section>),
    w("meetings", "Upcoming meetings", 1, meetingCard),
    w("projects", "Projects", 2, <ProjectOverview rows={rows} />),
    w("distribution", "Tasks by status", 1, distribution),
    w("activity", "My activity", 3, activityCard),
  ];

  // The first screen shows the present state of everything the viewer can see, unfiltered.
  const current = sprintLines(unwrap<Sprint[]>(sprintsRes), allTasks);
  const currentCard = <Card title={current.length > 1 ? "Active sprints" : "Current sprint"} flush actions={<More href={`${base}/sprints`}>All sprints</More>}><SprintLines sprints={current.slice(0, 3)} base={base} projects={projectNames} /></Card>;
  const dueSoon = dueCard(deadlinesOf(manager ? allTasks : myTasks, current, openProjects));
  const latestCard = <Card title="Latest activity" flush actions={<More href={`${base}/activity`} />}><ActivityList items={unwrap<Activity[]>(latestRes)} empty="Nothing has happened yet" /></Card>;
  const verify = everyOpenBug.filter((b) => b.status === "ready_for_qa");
  const openIds = new Set(openProjects.map((p) => p.id));
  // Cases of finished or archived projects are no longer anyone's to run.
  const cases = ((testsRes?.data ?? []) as TestCase[]).filter((c) => openIds.has(c.project_id));
  const tests = testSummary(cases, allBugs);
  const resolution = bugResolution(allBugs);
  const qualityRows = [
    { label: "Fixes ready to check", value: verify.length, href: `${base}/bugs?scope=verify`, tone: "warning" as const },
    { label: "Reopened bugs", value: everyOpenBug.filter((b) => b.status === "reopened").length, href: `${base}/bugs`, tone: "danger" as const },
    { label: "Tasks in testing", value: allTasks.filter((t) => t.status === "qa_testing").length, href: `${base}/tasks?layout=board` },
    // Left out rather than shown as nought when they could not be read.
    ...(testsRes?.error ? [] : [
      { label: "Failing test cases", value: tests.failed.length, tone: "danger" as const },
      { label: "Blocked test cases", value: tests.blocked.length, tone: "warning" as const },
      { label: "Test cases not run yet", value: tests.notRun.length },
    ]),
  ];
  const resolutionRow = resolution.total > 0 && (
    <div className="border-t border-line px-4 py-3">
      <p className="mb-1.5 text-xs text-muted">{resolution.fixed} of {resolution.total} reported bugs are fixed and checked</p>
      <Progress value={percent(resolution.fixed, resolution.total)} label="Bugs fixed and checked" />
    </div>
  );
  const qualityCard = <Card title="Testing and quality" flush><CountLines rows={qualityRows} />{resolutionRow}</Card>;
  // Run again first, then what failed, is blocked or has never been run.
  const toRun = [...new Map([...tests.retest, ...tests.failed, ...tests.blocked, ...tests.notRun].map((c) => [c.id, c as TestCase])).values()];
  const retest = new Set(tests.retest.map((c) => c.id));
  const testCard = (
    <Card title={`Test cases to run (${toRun.length})`} flush>
      <SimpleLines empty={testsRes?.error ? "Test cases could not be loaded" : cases.length ? "Every test case has passed" : "No test cases yet"} rows={toRun.slice(0, 8).map((c) => ({
        id: c.id, title: `TC-${c.number} ${c.title}`, href: `${base}/projects/${c.project_id}?tab=tests`,
        meta: `${projectNames[c.project_id] ?? "Project"} · ${c.last_run_at ? `last run ${fmtDate(c.last_run_at, zone)}` : "not run yet"}`,
        badge: retest.has(c.id) ? { label: "Fix ready, run again", tone: "warning" } : c.last_result === "failed" ? { label: "Failed", tone: "danger" } : c.last_result === "blocked" ? { label: "Blocked", tone: "warning" } : { label: "Not run", tone: "neutral" },
      }))} />
    </Card>
  );
  const health = projectRows(openProjects, ctx.members, progress, allBugs, allTasks, today).map((r) => ({
    id: r.id, name: r.name, done: r.done, total: r.total, due: r.due,
    health: projectHealth({ status: r.status, due: r.due, total: r.total, done: r.done, overdue: r.overdue ?? 0, critical: allBugs.filter((b) => b.project_id === r.id && !BUG_DONE.includes(b.status) && b.severity === "critical").length }, today),
  }));
  const triage = everyOpenBug.filter((b) => b.status === "reported");
  const pendingInvites = openInvitations(invites, new Date());
  const yourTasks = (
    <section className="min-w-0" aria-labelledby="home-tasks">
      <div className="mb-2 flex items-baseline justify-between gap-2"><h2 id="home-tasks" className="text-sm font-semibold">Your tasks</h2><More href={`${base}/tasks?scope=mine`} /></div>
      {myBoard.length ? <Board id="home-board" tasks={myBoard} adds={false} /> : <div className="card"><Empty compact title="No open tasks assigned to you" /></div>}
    </section>
  );
  const bugsForMeCard = <Card title={`Bugs for you (${bugsForMe.length})`} flush actions={<More href={`${base}/bugs?scope=mine`} />}>{bugList(bugsForMe, "No open bugs assigned to you")}</Card>;
  const rest = (
    <>
      {reportedByMe.length > 0 && <Card title={`Bugs you reported (${reportedByMe.length})`} flush actions={<More href={`${base}/bugs`} />}>{bugList(reportedByMe, "")}</Card>}
      {followUps.length > 0 && <div id="follow-ups" className="min-w-0"><FollowUps items={followUps} showMeeting titles={followUpTitles} /></div>}
    </>
  );

  return (
    <>
      {header}
      <QuickActions />
      {steps.length > 0 && <GettingStarted steps={steps} />}
      <NextStep item={attention[0]} calm="Nothing is waiting on you right now." />
      <AttentionList items={attention.slice(1)} />
      {/* The work itself on the left; what is coming and what has happened on the right. */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <div className="min-w-0 space-y-4 xl:col-span-2">
          {manager ? (
            <>
              <Card title="How the projects are going" flush actions={<><More href={`${base}/reports`}>Reports</More><More href={`${base}/projects`} /></>}><ProjectProgress rows={health} base={base} empty="No project yet" /></Card>
              <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
                <Card title={`New bugs to look at (${triage.length})`} flush actions={<More href={`${base}/bugs`} />}>{bugList(triage, "No new bugs")}</Card>
                {qualityCard}
              </div>
              {asked.length > 0 && <Card title={`Client requests (${asked.length})`} flush actions={<More href={`${base}/requests`} />}><RequestLines rows={asked.slice(0, 5)} empty="Nothing is waiting" /></Card>}
              {myTasks.length > 0 && yourTasks}
              {bugsForMe.length > 0 && bugsForMeCard}
            </>
          ) : qa ? (
            <>
              <Card title={`Fixes waiting for you to check (${verify.length})`} flush actions={<More href={`${base}/bugs?scope=verify`} />}>{bugList(verify, "Nothing is waiting to be checked")}</Card>
              {testCard}
              {myTasks.length > 0 && yourTasks}
              {bugsForMe.length > 0 && bugsForMeCard}
            </>
          ) : (
            <>
              {yourTasks}
              {bugsForMeCard}
            </>
          )}
          {rest}
        </div>
        <div className="min-w-0 space-y-4">
          {qa && qualityCard}
          {currentCard}
          {dueSoon}
          {myMeetingCard}
          {manager && pendingInvites.length > 0 && <Card title={`Invitations not yet accepted (${pendingInvites.length})`} flush actions={<More href={`${base}/invitations`}>Manage</More>}><SimpleLines empty="" rows={pendingInvites.slice(0, 5).map((i) => ({ id: i.id, title: i.email, meta: `${optionOf(ROLES, i.role).label} · expires ${fmtDate(i.expires_at, zone)}`, href: `${base}/invitations` }))} /></Card>}
          {latestCard}
        </div>
      </div>
      <MoreDetail open={filtered}>{filters}<DashboardGrid widgets={widgets} layout={layout} /></MoreDetail>
    </>
  );
}
