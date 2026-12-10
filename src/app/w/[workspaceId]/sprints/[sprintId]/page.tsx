import { AlertTriangle, CheckCircle2, CircleDot, Clock, ListTodo, MoveRight, Target } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { Chart } from "@/components/charts";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { SprintActions, SprintWork } from "@/components/features/sprints";
import { Crumbs } from "@/components/shell/crumbs";
import { BarList, Card, Metrics, Notice, PageHeader, Status } from "@/components/ui";
import { SPRINT_STATUSES, workflow } from "@/lib/constants";
import { unwrap, withWorkspace } from "@/lib/data";
import { fmtDate, percent, todayIn } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { burndown, velocity } from "@/lib/metrics";
import { isClient } from "@/lib/permissions";
import { groupSprints } from "@/lib/sprint-groups";
import { createClient } from "@/lib/supabase/server";
import type { Sprint, Task } from "@/lib/types";

export const metadata = { title: "Sprint" };

export default async function SprintPage({ params }: { params: Promise<{ workspaceId: string; sprintId: string }> }) {
  const { workspaceId, sprintId } = await params;
  if (!isUuid(sprintId)) notFound();
  const db = await createClient();
  const [ctx, [everyRes, info]] = await withWorkspace(workspaceId, () => Promise.all([
    // Every sprint of the workspace: this one, its other parts and the earlier ones all come from it.
    db.from("sprints").select("*").eq("workspace_id", workspaceId).order("start_date"),
    db.rpc("sprint_share_info", { p_sprint: sprintId }),
  ]));
  if (isClient(ctx)) redirect(`/w/${workspaceId}/projects`);
  const every = unwrap<Sprint[]>(everyRes);
  const sprint = every.find((s) => s.id === sprintId);
  if (!sprint) {
    // A shared link may name a project the viewer is not on; show them their part of the same sprint.
    const { data: mine } = await db.rpc("my_sprint_part", { p_sprint: sprintId });
    if (mine) redirect(`/w/${workspaceId}/sprints/${mine as string}`);
    notFound();
  }
  // A shared sprint is shown from every part the viewer can read, as one.
  const others = sprint.group_id ? every.filter((s) => s.group_id === sprint.group_id && s.id !== sprint.id).sort((a, b) => a.project_id.localeCompare(b.project_id)) : [];
  const [shown] = groupSprints([sprint, ...others]);
  const share = (sprint.group_id ? info.data ?? null : null) as { can_manage: boolean; hidden: boolean } | null;
  const projectIds = shown.parts.map((p) => p.project_id);
  const siblings = every.filter((s) => projectIds.includes(s.project_id));
  const [tasksRes, backlogRes] = await Promise.all([
    db.from("tasks").select("*").in("sprint_id", shown.parts.map((p) => p.id)).order("position"),
    db.from("tasks").select("*").in("project_id", projectIds).is("sprint_id", null).neq("status", "done").order("position").limit(500),
  ]);
  const tasks = unwrap<Task[]>(tasksRes);
  const project = ctx.projects.find((p) => p.id === sprint.project_id)!;
  const shared = !!sprint.group_id;
  const projectNames = projectIds.map((id) => ctx.projects.find((p) => p.id === id)?.name).filter(Boolean).join(", ");
  const today = todayIn(ctx.profile.timezone);
  const chart = burndown(shown, tasks, today, ctx.profile.timezone);
  const report = shown.status === "completed" ? shown.report : null;
  const total = report?.committed_tasks ?? tasks.length;
  const done = report?.completed_tasks ?? tasks.filter((t) => t.status === "done").length;
  const inProgress = tasks.filter((t) => ["in_progress", "in_review", "qa_testing"].includes(t.status)).length;
  const overdue = tasks.filter((t) => t.status !== "done" && t.due_date && t.due_date < today).length;
  const hours = report ? report.committed_hours : tasks.reduce((n, t) => n + Number(t.estimate_hours ?? 0), 0);
  const doneHours = report ? report.completed_hours : tasks.filter((t) => t.status === "done").reduce((n, t) => n + Number(t.estimate_hours ?? 0), 0);
  const labels = workflow(ctx.workspace.settings.workflow, shared ? undefined : project.settings);
  // Sprints completed before story points existed have no figure, which is not the same as zero.
  const points = report ? (report.committed_points === undefined ? null : { total: report.committed_points, done: report.completed_points ?? 0, missing: report.unpointed_tasks ?? 0 })
    : ctx.upToDate ? { total: tasks.reduce((n, t) => n + (t.story_points ?? 0), 0), done: tasks.filter((t) => t.status === "done").reduce((n, t) => n + (t.story_points ?? 0), 0), missing: tasks.filter((t) => t.story_points == null).length } : null;
  const history = velocity(groupSprints(siblings)).slice(-8);
  const statusRows = report ? report.tasks : tasks;

  return (
    <>
      <Crumbs items={[{ label: "Sprints", href: "/sprints" }, ...(shared ? [] : [{ label: project.name, href: `/projects/${project.id}?tab=sprints` }]), { label: sprint.name }]} />
      <PageHeader title={sprint.name}
        description={<span className="inline-flex flex-wrap items-center gap-2"><Status options={SPRINT_STATUSES} value={shown.status} /><span>{projectNames}</span><span aria-hidden>·</span><span>{fmtDate(sprint.start_date)} – {fmtDate(sprint.end_date)}</span></span>}
        actions={<>{shown.status !== "completed" && <NewTaskButton defaults={{ project_id: project.id, sprint_id: sprint.id }} label="Add task" secondary />}<SprintActions sprint={shown} siblings={siblings} mayManage={share?.can_manage} afterDelete={`/w/${workspaceId}/sprints${shared ? "" : `?project=${project.id}`}`} /></>} />
      {share?.hidden && <div className="mb-4"><Notice>This sprint also covers projects you cannot open. The figures and tasks here are from yours only.</Notice></div>}
      {sprint.goal && <p className="card mb-4 px-4 py-2.5 text-sm"><span className="mr-2 text-xs font-semibold text-muted">Goal</span>{sprint.goal}</p>}
      <Metrics className="mb-4" items={[
        { label: "Total tasks", value: total, hint: percent(done, total) === null ? "No tasks" : `${percent(done, total)}% complete`, icon: ListTodo },
        { label: "Completed", value: done, icon: CheckCircle2 },
        report ? { label: "Carried forward", value: report.carried_tasks, icon: MoveRight } : { label: "In progress", value: inProgress, hint: "including review and QA", icon: CircleDot },
        { label: "Remaining", value: total - done, icon: ListTodo },
        report ? { label: "Unestimated", value: report.unestimated_tasks, icon: Clock } : { label: "Overdue", value: overdue, tone: overdue ? "danger" : undefined, icon: AlertTriangle },
        { label: "Estimated hours", value: `${doneHours} / ${hours}`, hint: "completed / committed", icon: Clock },
        ...(points === null ? [] : [{ label: "Effort points", value: `${points.done} / ${points.total}`, hint: points.missing ? `${points.missing} task(s) without points` : "completed / committed", icon: Target }]),
      ]} />
      <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <Chart title={`Burndown (${chart.unit})`} kind="lines" xKey="day" xLabel="Day" data={chart.data} series={[{ key: "remaining", label: "Remaining" }, { key: "ideal", label: "Ideal", dashed: true }]}
            empty="Add tasks to this sprint to see a burndown"
            note={[chart.unit === "tasks" && chart.unestimated > 0 ? `Counting tasks because ${chart.unestimated} have no estimate.` : null,
              shown.status === "active" ? "Based on the sprint's current scope." : shown.status === "planned" ? "Remaining work appears once the sprint starts." : "Snapshot taken when the sprint was completed."].filter(Boolean).join(" ")} />
        </div>
        <div className="min-w-0 space-y-4">
          <Card title={report ? "Status at close" : "Tasks by status"}><BarList empty="No tasks" items={labels.taskStatuses.map((s) => ({ label: s.label, tone: s.tone, count: statusRows.filter((t) => t.status === s.value).length }))} /></Card>
          {!report && <Card title="Tasks by assignee"><BarList empty="No tasks" items={[...ctx.members.map((m) => ({ label: m.name, count: tasks.filter((t) => t.assignee_id === m.user_id).length })), { label: "Unassigned", count: tasks.filter((t) => !t.assignee_id).length }].filter((i) => i.count > 0)} /></Card>}
        </div>
      </div>
      <div className="space-y-4">
        {report ? (
          <Card title="Completion snapshot" flush>
            <div className="overflow-x-auto"><table className="table"><thead><tr><th>ID</th><th>Task</th><th>Status at close</th><th>Estimate</th></tr></thead><tbody>
              {report.tasks.map((t) => <tr key={t.id}><td className="font-mono text-xs whitespace-nowrap text-muted">{t.key}</td><td className="w-full min-w-40 font-medium">{t.title}</td><td><Status options={labels.taskStatuses} value={t.status} /></td><td>{t.estimate_hours === null ? "—" : `${t.estimate_hours} h`}</td></tr>)}
            </tbody></table></div>
          </Card>
        ) : <SprintWork sprint={shown} tasks={tasks} backlog={unwrap<Task[]>(backlogRes)} sprints={siblings} />}
        {history.length > 0 && (
          <Chart title={`${shared ? "These projects" : project.name}: completed sprints`} kind="columns" xKey="name" xLabel="Sprint" series={[{ key: "committed", label: "Committed tasks" }, { key: "completed", label: "Completed tasks" }]}
            data={history.map((s) => ({ name: s.name, committed: s.committed_tasks, completed: s.completed_tasks }))} note="From the snapshot saved when each sprint was completed." />
        )}
      </div>
    </>
  );
}
