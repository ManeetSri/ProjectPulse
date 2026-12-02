import Link from "next/link";
import { Chart } from "@/components/charts";
import { ActivityList } from "@/components/features/discussion";
import { NewProjectButton } from "@/components/dialogs/project-dialog";
import { NewBugButton } from "@/components/dialogs/bug-dialog";
import { TaskTable } from "@/components/features/tasks";
import { BugLines, MeetingLines } from "@/components/lists";
import { Card, Empty, PageHeader, Progress, Stat } from "@/components/ui";
import { BUG_DONE, ROLES, optionOf } from "@/lib/constants";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { fmtDate, fmtDateTime, percent, todayIn } from "@/lib/format";
import { workload } from "@/lib/metrics";
import { isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Activity, Bug, Meeting, ProgressRow, StatusEvent, Task } from "@/lib/types";

export const metadata = { title: "Overview" };

export default async function Overview({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  const db = await createClient();
  const base = `/w/${workspaceId}`;
  const zone = ctx.profile.timezone;
  const today = todayIn(zone);
  const client = isClient(ctx);
  const personal = ctx.role === "developer" || ctx.role === "qa";

  const [progressRes, bugs, meetingsRes] = await Promise.all([
    db.rpc("project_progress", { p_workspace: workspaceId }),
    fetchAll<Bug>(() => db.from("bugs").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false })),
    db.from("meetings").select("*").eq("workspace_id", workspaceId).eq("status", "scheduled").gte("ends_at", new Date().toISOString()).order("starts_at").limit(6),
  ]);
  const progress = unwrap<ProgressRow[]>(progressRes);
  const meetings = unwrap<Meeting[]>(meetingsRes);
  const openBugs = bugs.filter((b) => !BUG_DONE.includes(b.status));
  const current = ctx.projects.filter((p) => p.status !== "completed" && p.status !== "archived");
  const rowOf = (id: string) => progress.find((r) => r.project_id === id);
  const sprints = current.filter((p) => rowOf(p.id)?.sprint_name);
  const first = ctx.profile.full_name.split(" ")[0] || "there";

  const projectProgress = (
    <Card title="Project completion" flush>
      {current.length === 0 ? <Empty title="No active projects" hint={client ? "Projects shared with you will appear here." : undefined} action={<NewProjectButton />} /> : (
        <ul className="divide-y divide-line">
          {current.map((p) => {
            const r = rowOf(p.id);
            return (
              <li key={p.id} className="grid grid-cols-[1fr_9rem] items-center gap-3 px-4 py-2.5">
                <div className="min-w-0"><Link href={`${base}/projects/${p.id}`} className="block truncate text-sm font-medium hover:underline">{p.name}</Link><p className="text-xs text-muted">{r?.done_tasks ?? 0}/{r?.total_tasks ?? 0} tasks{p.deadline && ` · due ${fmtDate(p.deadline)}`}</p></div>
                <Progress value={percent(r?.done_tasks ?? 0, r?.total_tasks ?? 0)} label={`${p.name} completion`} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );

  const activeSprints = (
    <Card title="Active sprints" flush>
      {sprints.length === 0 ? <Empty title="No active sprint" /> : (
        <ul className="divide-y divide-line">
          {sprints.map((p) => {
            const r = rowOf(p.id)!;
            return (
              <li key={p.id} className="grid grid-cols-[1fr_9rem] items-center gap-3 px-4 py-2.5">
                <div className="min-w-0"><Link href={client ? `${base}/projects/${p.id}` : `${base}/sprints?project=${p.id}`} className="block truncate text-sm font-medium hover:underline">{r.sprint_name}</Link><p className="text-xs text-muted">{p.name} · {r.sprint_done}/{r.sprint_total} done · ends {fmtDate(r.sprint_end)}</p></div>
                <Progress value={percent(r.sprint_done, r.sprint_total)} label={`${r.sprint_name} progress`} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );

  const meetingCard = <Card title="Upcoming meetings" flush actions={<Link className="text-xs font-medium text-accent-text hover:underline" href={`${base}/meetings`}>Calendar</Link>}><MeetingLines meetings={meetings} base={base} zone={zone} /></Card>;
  const header = (
    <PageHeader title={`Welcome, ${first}`} description={`${ctx.workspace.name} · ${optionOf(ROLES, ctx.role).label}`} actions={<NewBugButton variant="secondary" />} />
  );

  if (client) {
    const history = unwrap<(StatusEvent & { bugs: { id: string; key: string; title: string } })[]>(
      await db.from("bug_status_history").select("*, bugs!inner(id, key, title)").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(8));
    const mine = bugs.filter((b) => b.reporter_id === ctx.userId);
    return (
      <>
        {header}
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Shared projects" value={current.length} href={`${base}/projects`} />
          <Stat label="Your open reports" value={mine.filter((b) => !BUG_DONE.includes(b.status)).length} href={`${base}/bugs`} />
          <Stat label="Your resolved reports" value={mine.filter((b) => ["verified", "closed"].includes(b.status)).length} />
          <Stat label="Upcoming meetings" value={meetings.length} href={`${base}/meetings?view=agenda`} />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {projectProgress}{activeSprints}{meetingCard}
          <Card title="Recent updates" flush>
            {history.length === 0 ? <Empty title="No updates yet" /> : (
              <ul className="divide-y divide-line">{history.map((h) => (
                <li key={h.id} className="px-4 py-2.5 text-sm"><Link href={`${base}/bugs/${h.bugs.id}`} className="font-medium hover:underline">{h.bugs.key} {h.bugs.title}</Link>
                  <p className="text-xs text-muted">{h.to_status.replaceAll("_", " ")} · {fmtDateTime(h.created_at, zone)}</p></li>
              ))}</ul>
            )}
          </Card>
        </div>
      </>
    );
  }

  const [tasks, activityRes] = await Promise.all([
    fetchAll<Task>(() => db.from("tasks").select("*").eq("workspace_id", workspaceId)),
    db.from("activity_logs").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(10),
  ]);
  const activity = unwrap<Activity[]>(activityRes);
  const pending = tasks.filter((t) => t.status !== "done");
  const mine = pending.filter((t) => t.assignee_id === ctx.userId);
  const overdue = (list: Task[]) => list.filter((t) => t.due_date && t.due_date < today);
  const myBugs = openBugs.filter((b) => b.assignee_id === ctx.userId);
  const toVerify = bugs.filter((b) => b.status === "ready_for_qa");
  const testing = pending.filter((t) => t.status === "qa_testing");
  const scope = personal ? mine : pending;

  return (
    <>
      {header}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {personal ? (
          <>
            <Stat label="My open tasks" value={mine.length} href={`${base}/board?view=mine`} />
            <Stat label="My overdue tasks" value={overdue(mine).length} tone={overdue(mine).length ? "danger" : undefined} href={`${base}/board?view=mine&overdue=1`} />
            {ctx.role === "qa" ? (
              <>
                <Stat label="Bugs ready for QA" value={toVerify.length} href={`${base}/bugs?view=kanban`} tone={toVerify.length ? "warning" : undefined} />
                <Stat label="Tasks in QA testing" value={testing.length} href={`${base}/board`} />
              </>
            ) : (
              <>
                <Stat label="Bugs assigned to me" value={myBugs.length} href={`${base}/bugs`} />
                <Stat label="My critical bugs" value={myBugs.filter((b) => b.severity === "critical").length} tone={myBugs.some((b) => b.severity === "critical") ? "danger" : undefined} />
              </>
            )}
          </>
        ) : (
          <>
            <Stat label="Active projects" value={current.length} hint={`${sprints.length} with an active sprint`} href={`${base}/projects`} />
            <Stat label="Pending tasks" value={pending.length} hint={`${mine.length} assigned to you`} href={`${base}/board`} />
            <Stat label="Overdue tasks" value={overdue(pending).length} tone={overdue(pending).length ? "danger" : undefined} href={`${base}/board?view=table&overdue=1`} />
            <Stat label="Open bugs" value={openBugs.length} hint={`${openBugs.filter((b) => b.severity === "critical").length} critical`} tone={openBugs.some((b) => b.severity === "critical") ? "danger" : undefined} href={`${base}/bugs`} />
          </>
        )}
      </div>
      <div className="space-y-4">
        <section>
          <h2 className="mb-2 text-sm font-semibold">{personal ? "My tasks" : "Tasks assigned to me"}</h2>
          <TaskTable tasks={mine.slice(0, 8)} emptyHint="Nothing is assigned to you right now." />
        </section>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {activeSprints}
          {meetingCard}
          <Card title={ctx.role === "qa" ? "Waiting for verification" : personal ? "My open bugs" : "Critical and recent open bugs"} flush>
            <BugLines base={base} empty="Nothing waiting." bugs={(ctx.role === "qa" ? toVerify : personal ? myBugs : [...openBugs].sort((a, b) => Number(b.severity === "critical") - Number(a.severity === "critical"))).slice(0, 6)} />
          </Card>
          {projectProgress}
          {!personal && (
            <Chart title="Team workload (open items)" kind="bars" xKey="name" xLabel="Person" series={[{ key: "tasks", label: "Tasks" }, { key: "bugs", label: "Bugs" }]}
              data={workload(ctx.members.filter((m) => m.role !== "client"), scope, openBugs)} empty="No assigned open work" />
          )}
          <Card title="Recent activity"><ActivityList items={activity} /></Card>
        </div>
      </div>
    </>
  );
}
