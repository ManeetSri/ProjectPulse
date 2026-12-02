import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Chart } from "@/components/charts";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { SprintActions } from "@/components/features/sprints";
import { Board } from "@/components/features/tasks";
import { Card, Empty, Notice, PageHeader, Stat, Status } from "@/components/ui";
import { SPRINT_STATUSES, workflow } from "@/lib/constants";
import { getWorkspace, unwrap } from "@/lib/data";
import { fmtDate, percent, todayIn } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { burndown } from "@/lib/metrics";
import { isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Sprint, Task } from "@/lib/types";

export const metadata = { title: "Sprint" };

export default async function SprintPage({ params }: { params: Promise<{ workspaceId: string; sprintId: string }> }) {
  const { workspaceId, sprintId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (isClient(ctx)) redirect(`/w/${workspaceId}/projects`);
  if (!isUuid(sprintId)) notFound();
  const db = await createClient();
  const sprint = unwrap<Sprint | null>(await db.from("sprints").select("*").eq("id", sprintId).eq("workspace_id", workspaceId).maybeSingle());
  if (!sprint) notFound();
  const [tasksRes, siblingsRes] = await Promise.all([
    db.from("tasks").select("*").eq("sprint_id", sprintId).order("position"),
    db.from("sprints").select("*").eq("project_id", sprint.project_id).order("start_date"),
  ]);
  const tasks = unwrap<Task[]>(tasksRes), siblings = unwrap<Sprint[]>(siblingsRes);
  const project = ctx.projects.find((p) => p.id === sprint.project_id)!;
  const chart = burndown(sprint, tasks, todayIn(ctx.profile.timezone), ctx.profile.timezone);
  const report = sprint.status === "completed" ? sprint.report : null;
  const total = report?.committed_tasks ?? tasks.length;
  const done = report?.completed_tasks ?? tasks.filter((t) => t.status === "done").length;
  const labels = workflow(ctx.workspace.settings.workflow, project.settings);

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-xs text-muted">
        <Link href={`/w/${workspaceId}/sprints?project=${project.id}`} className="hover:underline">Sprint Planning</Link> / <Link href={`/w/${workspaceId}/projects/${project.id}`} className="hover:underline">{project.name}</Link> / {sprint.name}
      </nav>
      <PageHeader title={sprint.name}
        description={<span className="inline-flex flex-wrap items-center gap-2"><Status options={SPRINT_STATUSES} value={sprint.status} />{fmtDate(sprint.start_date)} – {fmtDate(sprint.end_date)}</span>}
        actions={<>{sprint.status !== "completed" && <NewTaskButton defaults={{ project_id: project.id, sprint_id: sprint.id }} label="Add task" />}<SprintActions sprint={sprint} siblings={siblings} afterDelete={`/w/${workspaceId}/sprints?project=${project.id}`} /></>} />
      {sprint.goal && <div className="mb-4"><Notice><strong>Goal:</strong> {sprint.goal}</Notice></div>}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Tasks done" value={`${done} / ${total}`} hint={percent(done, total) === null ? "No tasks" : `${percent(done, total)}% complete`} />
        <Stat label="Estimated hours" value={report ? report.committed_hours : tasks.reduce((n, t) => n + Number(t.estimate_hours ?? 0), 0)} />
        <Stat label="Completed hours (estimate)" value={report ? report.completed_hours : tasks.filter((t) => t.status === "done").reduce((n, t) => n + Number(t.estimate_hours ?? 0), 0)} />
        <Stat label={report ? "Carried forward" : "Without estimate"} value={report ? report.carried_tasks : chart.unestimated} />
      </div>
      <div className="space-y-4">
        <Chart title={`Burndown (${chart.unit})`} kind="lines" xKey="day" xLabel="Day" data={chart.data} series={[{ key: "remaining", label: "Remaining" }, { key: "ideal", label: "Ideal" }]}
          empty="Add tasks to this sprint to see a burndown"
          note={[chart.unit === "tasks" && chart.unestimated > 0 ? `Counting tasks because ${chart.unestimated} have no estimate.` : null,
            sprint.status === "active" ? "Based on the sprint's current scope." : sprint.status === "planned" ? "Remaining work appears once the sprint starts." : "Snapshot taken when the sprint was completed."].filter(Boolean).join(" ")} />
        {report ? (
          <Card title="Completion snapshot" flush>
            <div className="overflow-x-auto"><table className="table"><thead><tr><th>ID</th><th>Task</th><th>Status at close</th><th>Estimate</th></tr></thead><tbody>
              {report.tasks.map((t) => <tr key={t.id}><td className="text-muted">{t.key}</td><td className="font-medium">{t.title}</td><td><Status options={labels.taskStatuses} value={t.status} /></td><td>{t.estimate_hours === null ? "—" : `${t.estimate_hours} h`}</td></tr>)}
            </tbody></table></div>
          </Card>
        ) : tasks.length ? <Board tasks={tasks} projectId={project.id} includeBacklog={false} /> : <Card><Empty title="No tasks in this sprint" hint="Add tasks here or from the backlog in Sprint Planning." /></Card>}
      </div>
    </>
  );
}
