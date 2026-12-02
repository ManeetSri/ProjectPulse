import { redirect } from "next/navigation";
import { Chart } from "@/components/charts";
import { Button, Card, Empty, Notice, PageHeader, Progress, Stat } from "@/components/ui";
import { BUG_DONE, MEETING_TYPES, workflow } from "@/lib/constants";
import { fetchAll, getWorkspace } from "@/lib/data";
import { addDays, dateKey, fmtDate, percent, todayIn } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { countBy, openedVsClosed, resolution, velocity, weekOf, workload } from "@/lib/metrics";
import { isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem, Bug, Meeting, Sprint, Task } from "@/lib/types";

export const metadata = { title: "Reports & Analytics" };

const valid = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);

export default async function Reports({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ project?: string; from?: string; to?: string }> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (isClient(ctx)) redirect(`/w/${workspaceId}/overview`);
  const zone = ctx.profile.timezone;
  const today = todayIn(zone);
  const to = valid(query.to) ?? today;
  let from = valid(query.from) ?? addDays(to, -55);
  if (from > to) from = to;
  const project = isUuid(query.project) ? ctx.projects.find((p) => p.id === query.project) : undefined;
  const db = await createClient();
  const scoped = <T,>(table: string) => fetchAll<T>(() => {
    const q = db.from(table).select("*").eq("workspace_id", workspaceId);
    return project ? q.eq("project_id", project.id) : q;
  });
  const [tasks, bugs, sprints, meetings, actions] = await Promise.all([
    scoped<Task>("tasks"), scoped<Bug>("bugs"), scoped<Sprint>("sprints"), scoped<Meeting>("meetings"), scoped<ActionItem>("action_items"),
  ]);
  const inRange = (value: string | null) => !!value && dateKey(value, zone) >= from && dateKey(value, zone) <= to;

  const flow = workflow(ctx.workspace.settings.workflow, project?.settings);
  const projectName = (id: string) => ctx.projects.find((p) => p.id === id)?.name ?? "";
  const done = velocity(sprints.filter((s) => inRange(s.completed_at))).slice(-10);
  const pending = tasks.filter((t) => t.status !== "done");
  const overdue = pending.filter((t) => t.due_date && t.due_date < today);
  const created = bugs.filter((b) => inRange(b.created_at));
  const rate = resolution(created);
  const completed = tasks.filter((t) => inRange(t.completed_at));
  const weeks: string[] = [];
  for (let w = weekOf(from); w <= to && weeks.length < 60; w = addDays(w, 7)) weeks.push(w);
  const held = meetings.filter((m) => inRange(m.starts_at));
  const items = actions.filter((a) => inRange(a.created_at));
  const managers = ctx.role === "admin" || ctx.role === "project_manager";
  const projects = project ? [project] : ctx.projects.filter((p) => p.status !== "archived");

  return (
    <>
      <PageHeader title="Reports & Analytics" description="Calculated from the records you can access. Nothing is estimated or filled in." />
      <form className="card mb-4 flex flex-wrap items-end gap-3 p-3" method="get">
        <label className="flex flex-col text-xs font-medium text-muted">Project
          <select name="project" defaultValue={project?.id ?? ""} className="control mt-1 !w-52"><option value="">All projects</option>{ctx.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
        <label className="flex flex-col text-xs font-medium text-muted">From<input type="date" name="from" defaultValue={from} max={today} className="control mt-1" /></label>
        <label className="flex flex-col text-xs font-medium text-muted">To<input type="date" name="to" defaultValue={to} className="control mt-1" /></label>
        <Button type="submit" variant="primary">Apply</Button>
        <p className="ml-auto text-xs text-muted">{fmtDate(from)} – {fmtDate(to)}</p>
      </form>

      <h2 className="mb-2 text-sm font-semibold">Right now</h2>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Pending tasks" value={pending.length} />
        <Stat label="Overdue tasks" value={overdue.length} tone={overdue.length ? "danger" : undefined} />
        <Stat label="Open bugs" value={bugs.filter((b) => !BUG_DONE.includes(b.status)).length} />
        <Stat label="Overdue action items" value={actions.filter((a) => a.status === "open" && a.due_date && a.due_date < today).length} />
      </div>

      <h2 className="mb-2 text-sm font-semibold">In the selected period</h2>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Tasks completed" value={completed.length} />
        <Stat label="Bugs reported" value={created.length} />
        <Stat label="Bug resolution rate" value={rate.rate === null ? "—" : `${rate.rate}%`} hint={rate.valid ? `${rate.resolved} of ${rate.valid} valid reports from this period` : "No valid reports"} />
        <Stat label="Average days to fix" value={rate.avgDays ?? "—"} hint={rate.avgDays === null ? "Nothing fixed yet" : "Reported to marked fixed"} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Chart title="Sprint velocity (tasks)" kind="columns" xKey="name" xLabel="Sprint" series={[{ key: "committed", label: "Committed" }, { key: "completed", label: "Completed" }]}
          data={done.map((s) => ({ name: s.name, committed: s.committed_tasks, completed: s.completed_tasks }))} empty="No sprint was completed in this period" note="Only completed sprints are counted." />
        <Chart title="Sprint velocity (estimated hours)" kind="columns" xKey="name" xLabel="Sprint" series={[{ key: "committed", label: "Committed" }, { key: "completed", label: "Completed" }]}
          data={done.filter((s) => s.unestimated_tasks === 0).map((s) => ({ name: s.name, committed: s.committed_hours, completed: s.completed_hours }))} empty="No fully estimated sprint completed"
          note={done.some((s) => s.unestimated_tasks > 0) ? `${done.filter((s) => s.unestimated_tasks > 0).length} sprint(s) left out because some tasks had no estimate.` : "Only completed sprints are counted."} />
        <Card title="Sprint completion" flush>
          {done.length === 0 ? <Empty title="No completed sprints in this period" /> : (
            <div className="overflow-x-auto"><table className="table"><thead><tr><th>Sprint</th><th>Done</th><th>Carried</th><th className="w-40">Completion</th></tr></thead><tbody>
              {done.map((s) => <tr key={s.id}><td className="font-medium">{s.name}</td><td>{s.completed_tasks}/{s.committed_tasks}</td><td>{s.carried_tasks}</td><td><Progress value={percent(s.completed_tasks, s.committed_tasks)} /></td></tr>)}
            </tbody></table></div>
          )}
        </Card>
        <Card title="Project progress (all time)" flush>
          {projects.length === 0 ? <Empty title="No projects" /> : (
            <div className="overflow-x-auto"><table className="table"><thead><tr><th>Project</th><th>Done</th><th>Overdue</th><th className="w-40">Progress</th></tr></thead><tbody>
              {projects.map((p) => {
                const own = tasks.filter((t) => t.project_id === p.id);
                const n = own.filter((t) => t.status === "done").length;
                return <tr key={p.id}><td className="font-medium">{projectName(p.id)}</td><td>{n}/{own.length}</td><td>{overdue.filter((t) => t.project_id === p.id).length}</td><td><Progress value={percent(n, own.length)} /></td></tr>;
              })}
            </tbody></table></div>
          )}
        </Card>
        <Chart title="Tasks completed per week" kind="columns" xKey="week" xLabel="Week of" series={[{ key: "count", label: "Completed" }]}
          data={weeks.map((w) => ({ week: fmtDate(w).replace(/ \d{4}$/, ""), count: completed.filter((t) => weekOf(dateKey(t.completed_at!, zone)) === w).length }))} empty="No tasks completed in this period" />
        <Chart title="Task status (now)" kind="bars" xKey="name" xLabel="Status" series={[{ key: "count", label: "Tasks" }]} data={countBy(tasks, flow.taskStatuses, (t) => t.status)} />
        <Chart title="Bugs opened vs closed" kind="lines" xKey="week" xLabel="Week of" series={[{ key: "opened", label: "Opened" }, { key: "closed", label: "Closed" }]}
          data={openedVsClosed(bugs, from, to, zone)} empty="No bugs opened or closed in this period" note="Closed includes rejected and duplicate reports." />
        <Chart title="Bug distribution by severity" kind="bars" xKey="name" xLabel="Severity" series={[{ key: "count", label: "Reported in period" }]} data={countBy(created, flow.severities, (b) => b.severity)} />
        <Chart title="Bug distribution by status" kind="bars" xKey="name" xLabel="Status" series={[{ key: "count", label: "Reported in period" }]} data={countBy(created, flow.bugStatuses, (b) => b.status).filter((d) => d.count > 0)} />
        {managers ? (
          <Chart title="Developer workload (now)" kind="bars" xKey="name" xLabel="Person" series={[{ key: "tasks", label: "Open tasks" }, { key: "bugs", label: "Open bugs" }]}
            data={workload(ctx.members.filter((m) => m.role !== "client"), tasks, bugs)} empty="No assigned open work" />
        ) : <Notice>Team workload is visible to admins and project managers.</Notice>}
        <Chart title="Meetings by type" kind="bars" xKey="name" xLabel="Type" series={[{ key: "count", label: "Meetings" }]} data={countBy(held.filter((m) => m.status !== "cancelled"), MEETING_TYPES, (m) => m.meeting_type).filter((d) => d.count > 0)}
          empty="No meetings in this period" note={held.length ? `${held.filter((m) => m.status === "completed").length} completed, ${held.filter((m) => m.status === "scheduled").length} scheduled, ${held.filter((m) => m.status === "cancelled").length} cancelled.` : undefined} />
        <Card title="Action items created in period">
          {items.length === 0 ? <Empty title="No action items in this period" /> : (
            <div className="space-y-3">
              <Progress value={percent(items.filter((a) => a.status === "done").length, items.length)} label="Action items completed" />
              <p className="text-sm text-muted">{items.filter((a) => a.status === "done").length} of {items.length} done · {items.filter((a) => a.status === "open" && a.due_date && a.due_date < today).length} overdue</p>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
