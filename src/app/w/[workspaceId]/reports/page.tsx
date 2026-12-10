import { FoldOnPhone } from "@/components/fold";
import { AccessDenied } from "@/components/access-denied";
import Link from "next/link";
import { Chart } from "@/components/charts";
import { BarList, Button, buttonClass, Card, Empty, Metrics, Notice, PageHeader, Person, Progress, Status, Tabs, textLink, rowLink } from "@/components/ui";
import { BUG_DONE, MEETING_TYPES, PROJECT_STATUSES, TASK_TYPES, workflow } from "@/lib/constants";
import { fetchAll, getWorkspace } from "@/lib/data";
import { addDays, dateKey, fmtDate, percent, todayIn } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { burndown, countBy, openedVsClosed, resolution, velocity, weekOf, workload } from "@/lib/metrics";
import { can, canVisit } from "@/lib/permissions";
import { groupSprints } from "@/lib/sprint-groups";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem, Bug, Meeting, Sprint, StatusEvent, Task } from "@/lib/types";

export const metadata = { title: "Reports" };

const valid = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const TABS = [["overview", "Overview"], ["projects", "Projects"], ["sprints", "Sprints"], ["tasks", "Tasks"], ["bugs", "Bugs"], ["team", "Team"], ["meetings", "Meetings"]];
type Query = { tab?: string; project?: string; sprint?: string; member?: string; from?: string; to?: string; tstatus?: string | string[]; bstatus?: string | string[] };
const TASK_TABS = ["overview", "projects", "tasks", "team"];
const BUG_TABS = ["overview", "projects", "bugs", "team"];

export default async function Reports({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Query> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "reports")) return <AccessDenied workspaceId={workspaceId} what="reports" />;
  const zone = ctx.profile.timezone;
  const today = todayIn(zone);
  const tab = TABS.some(([k]) => k === query.tab) ? query.tab! : "overview";
  const to = valid(query.to) ?? today;
  let from = valid(query.from) ?? addDays(to, -55);
  if (from > to) from = to;
  const project = isUuid(query.project) ? ctx.projects.find((p) => p.id === query.project) : undefined;
  const managers = can(ctx, "reports.team");
  const member = managers && isUuid(query.member) ? ctx.members.find((m) => m.user_id === query.member) : undefined;
  const db = await createClient();
  const scoped = <T,>(table: string) => fetchAll<T>(() => {
    const q = db.from(table).select("*").eq("workspace_id", workspaceId);
    return project ? q.eq("project_id", project.id) : q;
  });
  const [allTasks, allBugs, allSprints, meetings, actions] = await Promise.all([
    scoped<Task>("tasks"), scoped<Bug>("bugs"), scoped<Sprint>("sprints"), scoped<Meeting>("meetings"), scoped<ActionItem>("action_items"),
  ]);
  // A sprint across several projects is reported as one, from the parts in view.
  const grouped = groupSprints(allSprints);
  const sprint = isUuid(query.sprint) ? grouped.find((s) => s.parts.some((p) => p.id === query.sprint)) : undefined;
  const inSprint = (task: Task, of: NonNullable<typeof sprint>) => of.parts.some((p) => p.id === task.sprint_id);
  const flow = workflow(ctx.workspace.settings.workflow, project?.settings);
  const picked = (value: string | string[] | undefined, options: { value: string }[]) => [value ?? []].flat().filter((v) => options.some((o) => o.value === v));
  const taskStatus = picked(query.tstatus, flow.taskStatuses), bugStatus = picked(query.bstatus, flow.bugStatuses);
  // The status choice narrows the records themselves, so every figure, chart and table below agrees.
  const tasks = allTasks.filter((t) => (!sprint || inSprint(t, sprint)) &&(!member || t.assignee_id === member.user_id) && (!taskStatus.length || taskStatus.includes(t.status)));
  const bugs = allBugs.filter((b) => (!member || b.assignee_id === member.user_id) && (!bugStatus.length || bugStatus.includes(b.status)));
  const sprints = sprint ? [sprint] : grouped;
  const inRange = (value: string | null) => !!value && dateKey(value, zone) >= from && dateKey(value, zone) <= to;

  const done = velocity(sprints.filter((s) => inRange(s.completed_at))).slice(-10);
  const pending = tasks.filter((t) => t.status !== "done");
  const overdue = pending.filter((t) => t.due_date && t.due_date < today);
  const openBugs = bugs.filter((b) => !BUG_DONE.includes(b.status));
  const created = bugs.filter((b) => inRange(b.created_at));
  const rate = resolution(created);
  const completed = tasks.filter((t) => inRange(t.completed_at));
  const weeks: string[] = [];
  for (let w = weekOf(from); w <= to && weeks.length < 60; w = addDays(w, 7)) weeks.push(w);
  const week = (w: string) => fmtDate(w).replace(/ \d{4}$/, "");
  const held = meetings.filter((m) => inRange(m.starts_at));
  const items = actions.filter((a) => inRange(a.created_at));
  const projects = project ? [project] : ctx.projects.filter((p) => p.status !== "archived");
  const team = ctx.members.filter((m) => m.role !== "client" && (!member || m.user_id === member.user_id));

  const base = `/w/${workspaceId}/reports`;
  const keep = new URLSearchParams(Object.entries({ project: project?.id, sprint: sprint?.id, member: member?.user_id, from, to }).filter((e): e is [string, string] => !!e[1]));
  for (const s of taskStatus) keep.append("tstatus", s);
  for (const s of bugStatus) keep.append("bstatus", s);
  const statuses = (name: string, label: string, options: { value: string; label: string }[], chosen: string[]) => (
    <details className="relative">
      <summary className={`${buttonClass()} list-none [&::-webkit-details-marker]:hidden ${chosen.length ? "!border-accent" : ""}`}>{label}: {chosen.length ? `${chosen.length} selected` : "all"}</summary>
      <fieldset className="absolute z-20 mt-1 w-52 space-y-1 rounded-lg border border-line-strong bg-elevated p-2.5 shadow-pop">
        <legend className="sr-only">{label}</legend>
        {options.map((o) => <label key={o.value} className="flex items-center gap-2 text-sm"><input type="checkbox" className="check" name={name} value={o.value} defaultChecked={chosen.includes(o.value)} />{o.label}</label>)}
        <p className="border-t border-line pt-1.5 text-xs text-muted">Press Apply to update.</p>
      </fieldset>
    </details>
  );
  // A filter chosen on another tab stays in force even where its control is not shown.
  const carried = (name: string, values: string[]) => values.map((v) => <input key={name + v} type="hidden" name={name} value={v} />);
  const preset = (days: number) => {
    const q = new URLSearchParams(keep);
    q.set("tab", tab); q.set("from", addDays(today, -(days - 1))); q.set("to", today);
    return `${base}?${q}`;
  };
  const select = (name: string, label: string, value: string | undefined, options: { value: string; label: string }[], all: string) => (
    <label className="flex flex-col gap-1 text-xs text-muted">{label}
      <select name={name} defaultValue={value ?? ""} className="control !w-44"><option value="">{all}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </label>
  );

  const velocityChart = <Chart title="Sprint velocity (tasks)" kind="columns" xKey="name" xLabel="Sprint" series={[{ key: "committed", label: "Committed" }, { key: "completed", label: "Completed" }]}
    data={done.map((s) => ({ name: s.name, committed: s.committed_tasks, completed: s.completed_tasks }))} empty="No sprint was completed in this period" note="Only completed sprints are counted." />;
  const completionTrend = <Chart title="Tasks completed per week" kind="columns" xKey="week" xLabel="Week of" series={[{ key: "count", label: "Completed" }]}
    data={weeks.map((w) => ({ week: week(w), count: completed.filter((t) => weekOf(dateKey(t.completed_at!, zone)) === w).length }))} empty="No tasks completed in this period" />;
  const openedClosed = <Chart title="Bugs opened vs closed" kind="lines" xKey="week" xLabel="Week of" series={[{ key: "opened", label: "Opened" }, { key: "closed", label: "Closed" }]}
    data={openedVsClosed(bugs, from, to, zone)} empty="No bugs opened or closed in this period" note="Closed includes rejected and duplicate reports." />;
  const projectTable = (
    <Card title="Project progress and health" description="All time totals for each project." flush>
      {projects.length === 0 ? <Empty compact title="No projects" /> : (
        <div className="overflow-x-auto"><table className="table"><thead><tr><th>Project</th><th className="hidden md:table-cell">Status</th><th>Done</th><th>Overdue</th><th className="hidden md:table-cell">Open bugs</th><th className="hidden lg:table-cell">Due</th><th className="w-40">Progress</th></tr></thead><tbody>
          {projects.map((p) => {
            const own = tasks.filter((t) => t.project_id === p.id);
            const n = own.filter((t) => t.status === "done").length;
            const late = overdue.filter((t) => t.project_id === p.id).length;
            return <tr key={p.id}><td className="w-full min-w-36 font-medium"><Link href={`/w/${workspaceId}/projects/${p.id}`} className={rowLink}>{p.name}</Link></td><td className="hidden md:table-cell"><Status options={PROJECT_STATUSES} value={p.status} /></td><td className="whitespace-nowrap tabular-nums">{n}/{own.length}</td><td className={late ? "font-medium text-danger tabular-nums" : "tabular-nums"}>{late}</td><td className="hidden tabular-nums md:table-cell">{openBugs.filter((b) => b.project_id === p.id).length}</td><td className="hidden whitespace-nowrap lg:table-cell">{fmtDate(p.deadline)}</td><td><Progress value={percent(n, own.length)} /></td></tr>;
          })}
        </tbody></table></div>
      )}
    </Card>
  );

  let body;
  if (tab === "projects") {
    body = (
      <div className="space-y-4">
        {projectTable}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Chart title="Tasks by project" kind="bars" xKey="name" xLabel="Project" series={[{ key: "done", label: "Done" }, { key: "open", label: "Open" }]}
            data={projects.map((p) => ({ name: p.name, done: tasks.filter((t) => t.project_id === p.id && t.status === "done").length, open: pending.filter((t) => t.project_id === p.id).length }))} empty="No tasks" />
          <Card title="Projects by status"><BarList empty="No projects" items={PROJECT_STATUSES.map((s) => ({ label: s.label, tone: s.tone, count: ctx.projects.filter((p) => p.status === s.value && (!project || p.id === project.id)).length }))} /></Card>
        </div>
      </div>
    );
  } else if (tab === "sprints") {
    const focus = sprint ?? grouped.filter((s) => s.status === "active").sort((a, b) => a.end_date.localeCompare(b.end_date))[0];
    const chart = focus ? burndown(focus, allTasks.filter((t) => inSprint(t, focus)), today, zone) : null;
    body = (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {focus && chart && <div className="min-w-0 lg:col-span-2"><Chart title={`Burndown: ${focus.name} (${chart.unit})`} kind="lines" xKey="day" xLabel="Day" data={chart.data} series={[{ key: "remaining", label: "Remaining" }, { key: "ideal", label: "Ideal", dashed: true }]} empty="This sprint has no tasks" note="Pick another sprint with the Sprint filter." /></div>}
        {velocityChart}
        <Chart title="Sprint velocity (estimated hours)" kind="columns" xKey="name" xLabel="Sprint" series={[{ key: "committed", label: "Committed" }, { key: "completed", label: "Completed" }]}
          data={done.filter((s) => s.unestimated_tasks === 0).map((s) => ({ name: s.name, committed: s.committed_hours, completed: s.completed_hours }))} empty="No fully estimated sprint completed"
          note={done.some((s) => s.unestimated_tasks > 0) ? `${done.filter((s) => s.unestimated_tasks > 0).length} sprint(s) left out because some tasks had no estimate.` : "Only completed sprints are counted."} />
        <div className="min-w-0 lg:col-span-2"><Chart title="Effort points finished per sprint" kind="columns" xKey="name" xLabel="Sprint" series={[{ key: "committed", label: "Committed" }, { key: "completed", label: "Completed" }]}
          data={done.filter((s) => (s.committed_points ?? 0) > 0).map((s) => ({ name: s.name, committed: s.committed_points!, completed: s.completed_points ?? 0 }))} empty="No finished sprint with effort points in this period" note="Sprints finished before effort points existed are not shown." /></div>
        <Card title="Planned vs completed, with carryover" flush className="lg:col-span-2">
          {done.length === 0 ? <Empty compact title="No completed sprints in this period" /> : (
            <div className="overflow-x-auto"><table className="table"><thead><tr><th>Sprint</th><th>Planned</th><th>Completed</th><th>Carried over</th><th className="w-40">Completion</th></tr></thead><tbody>
              {done.map((s) => <tr key={s.id}><td className="w-full min-w-36 font-medium"><Link href={`/w/${workspaceId}/sprints/${s.id}`} className={rowLink}>{s.name}</Link></td><td>{s.committed_tasks}</td><td>{s.completed_tasks}</td><td>{s.carried_tasks}</td><td><Progress value={percent(s.completed_tasks, s.committed_tasks)} /></td></tr>)}
            </tbody></table></div>
          )}
        </Card>
      </div>
    );
  } else if (tab === "tasks") {
    body = (
      <>
        <Metrics className="mb-4" items={[{ label: "Total tasks", value: tasks.length }, { label: "Open", value: pending.length }, { label: "Overdue", value: overdue.length, tone: overdue.length ? "danger" : undefined }, { label: "Completed in period", value: completed.length }]} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title="Tasks by status (now)"><BarList empty="No tasks" items={flow.taskStatuses.map((s) => ({ label: s.label, tone: s.tone, count: tasks.filter((t) => t.status === s.value).length }))} /></Card>
          {ctx.upToDate && <Card title="Tasks by type"><BarList empty="No tasks" items={TASK_TYPES.map((s) => ({ label: s.label, tone: s.tone, count: tasks.filter((t) => (t.type ?? "task") === s.value).length }))} /></Card>}
          {ctx.upToDate && <Chart title="Effort points by project" kind="bars" xKey="name" xLabel="Project" series={[{ key: "done", label: "Done" }, { key: "open", label: "Open" }]}
            data={projects.map((p) => ({ name: p.name, done: tasks.filter((t) => t.project_id === p.id && t.status === "done").reduce((n, t) => n + (t.story_points ?? 0), 0), open: pending.filter((t) => t.project_id === p.id).reduce((n, t) => n + (t.story_points ?? 0), 0) })).filter((d) => d.done + d.open > 0)} empty="No effort points recorded" />}
          <Card title="Open tasks by priority"><BarList empty="No open tasks" items={flow.taskPriorities.map((s) => ({ label: s.label, tone: s.tone, count: pending.filter((t) => t.priority === s.value).length }))} /></Card>
          {completionTrend}
          <Chart title="Overdue tasks by project" kind="bars" xKey="name" xLabel="Project" series={[{ key: "count", label: "Overdue" }]} data={countBy(overdue, projects.map((p) => ({ value: p.id, label: p.name })), (t) => t.project_id).filter((d) => d.count > 0)} empty="Nothing is overdue" />
        </div>
      </>
    );
  } else if (tab === "bugs") {
    const history = await fetchAll<StatusEvent & { bug_id: string }>(() => db.from("bug_status_history").select("*").eq("workspace_id", workspaceId).in("to_status", ["verified", "reopened"]));
    const ids = new Set(bugs.map((b) => b.id));
    const checks = history.filter((h) => ids.has(h.bug_id) && inRange(h.created_at));
    const verifiers = ctx.members.map((m) => ({ name: m.name, verified: checks.filter((h) => h.changed_by === m.user_id && h.to_status === "verified").length, reopened: checks.filter((h) => h.changed_by === m.user_id && h.to_status === "reopened").length })).filter((v) => v.verified + v.reopened > 0);
    body = (
      <>
        <Metrics className="mb-4" items={[
          { label: "Open now", value: openBugs.length }, { label: "Reported in period", value: created.length },
          { label: "Reopen events", value: checks.filter((h) => h.to_status === "reopened").length },
          { label: "Resolution rate", value: rate.rate === null ? "—" : `${rate.rate}%`, hint: rate.valid ? `${rate.resolved} of ${rate.valid} valid reports from this period` : "No valid reports" },
          { label: "Average days to fix", value: rate.avgDays ?? "—", hint: rate.avgDays === null ? "Nothing fixed yet" : "Reported to marked fixed" },
        ]} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {openedClosed}
          <Chart title="Bugs fixed per week" kind="columns" xKey="week" xLabel="Week of" series={[{ key: "count", label: "Fixed" }]} data={weeks.map((w) => ({ week: week(w), count: bugs.filter((b) => inRange(b.resolved_at) && weekOf(dateKey(b.resolved_at!, zone)) === w).length }))} empty="Nothing was fixed in this period" />
          <Card title="Reported in period, by severity"><BarList empty="No reports" items={flow.severities.map((s) => ({ label: s.label, tone: s.tone, count: created.filter((b) => b.severity === s.value).length }))} /></Card>
          <Card title="Reported in period, by status"><BarList empty="No reports" items={flow.bugStatuses.map((s) => ({ label: s.label, tone: s.tone, count: created.filter((b) => b.status === s.value).length })).filter((d) => d.count > 0)} /></Card>
          <div className="min-w-0 lg:col-span-2"><Chart title="QA verification in period" kind="bars" xKey="name" xLabel="Person" series={[{ key: "verified", label: "Verified" }, { key: "reopened", label: "Reopened" }]} data={verifiers} empty="No verification or reopening in this period" note="From bug status history." /></div>
        </div>
      </>
    );
  } else if (tab === "team") {
    body = managers ? (
      <div className="space-y-4">
        <Chart title="Open work by person (now)" kind="bars" xKey="name" xLabel="Person" series={[{ key: "tasks", label: "Open tasks" }, { key: "bugs", label: "Open bugs" }]} data={workload(team, tasks, bugs)} empty="No assigned open work" />
        <Card title="Assigned work and completion" flush>
          <div className="overflow-x-auto"><table className="table"><thead><tr><th>Person</th><th>Open tasks</th><th>Overdue</th><th>Completed in period</th><th className="hidden md:table-cell">Open estimate (h)</th><th className="hidden md:table-cell">Open bugs</th></tr></thead><tbody>
            {team.map((m) => <tr key={m.user_id}><td className="w-full min-w-36"><Person name={m.name} /></td><td>{pending.filter((t) => t.assignee_id === m.user_id).length}</td><td>{overdue.filter((t) => t.assignee_id === m.user_id).length}</td><td>{completed.filter((t) => t.assignee_id === m.user_id).length}</td><td className="hidden md:table-cell">{pending.filter((t) => t.assignee_id === m.user_id).reduce((n, t) => n + Number(t.estimate_hours ?? 0), 0)}</td><td className="hidden md:table-cell">{openBugs.filter((b) => b.assignee_id === m.user_id).length}</td></tr>)}
          </tbody></table></div>
          <p className="border-t border-line px-4 py-2 text-xs text-muted">Capacity is not recorded, so utilisation is not calculated.</p>
        </Card>
      </div>
    ) : <Notice>Team analytics are visible to workspace owners, admins and project managers.</Notice>;
  } else if (tab === "meetings") {
    body = (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Chart title="Meetings by type" kind="bars" xKey="name" xLabel="Type" series={[{ key: "count", label: "Meetings" }]} data={countBy(held.filter((m) => m.status !== "cancelled"), MEETING_TYPES, (m) => m.meeting_type).filter((d) => d.count > 0)}
          empty="No meetings in this period" note={held.length ? `${held.filter((m) => m.status === "completed").length} completed, ${held.filter((m) => m.status === "scheduled").length} scheduled, ${held.filter((m) => m.status === "cancelled").length} cancelled.` : undefined} />
        <Card title="Follow-ups created in period">
          {items.length === 0 ? <Empty compact title="No follow-ups in this period" /> : (
            <div className="space-y-3">
              <Progress value={percent(items.filter((a) => a.status === "done").length, items.length)} label="Follow-ups completed" />
              <p className="text-sm text-muted">{items.filter((a) => a.status === "done").length} of {items.length} done · {items.filter((a) => a.status === "open" && a.due_date && a.due_date < today).length} overdue</p>
            </div>
          )}
        </Card>
      </div>
    );
  } else {
    body = (
      <>
        <h2 className="mb-2 text-xs font-semibold text-muted">Right now</h2>
        <Metrics className="mb-4" items={[{ label: "Pending tasks", value: pending.length }, { label: "Overdue tasks", value: overdue.length, tone: overdue.length ? "danger" : undefined }, { label: "Open bugs", value: openBugs.length }, { label: "Overdue follow-ups", value: actions.filter((a) => a.status === "open" && a.due_date && a.due_date < today).length }]} />
        <h2 className="mb-2 text-xs font-semibold text-muted">In the selected period</h2>
        <Metrics className="mb-4" items={[{ label: "Tasks completed", value: completed.length }, { label: "Bugs reported", value: created.length }, { label: "Bug resolution rate", value: rate.rate === null ? "—" : `${rate.rate}%` }, { label: "Sprints completed", value: done.length }]} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {completionTrend}{openedClosed}{velocityChart}
          <Card title="Task status (now)"><BarList empty="No tasks" items={flow.taskStatuses.map((s) => ({ label: s.label, tone: s.tone, count: tasks.filter((t) => t.status === s.value).length }))} /></Card>
          <div className="min-w-0 lg:col-span-2">{projectTable}</div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Reports" description="Calculated from the records you can access. Nothing is estimated or filled in."
        actions={can(ctx, "workspace.export") && <Link href={`/w/${workspaceId}/export`} className={buttonClass()}>Export data</Link>} />
      <Tabs label="Report sections" active={tab} items={TABS.map(([key, label]) => ({ key, label, href: `${base}?${new URLSearchParams([...keep, ["tab", key]])}` }))} />
      <FoldOnPhone label={`Filters · ${fmtDate(from)} – ${fmtDate(to)}`}>
      <form className="card mb-4 flex flex-wrap items-end gap-3 p-3" method="get" key={keep.toString()}>
        <input type="hidden" name="tab" value={tab} />
        {select("project", "Project", project?.id, ctx.projects.map((p) => ({ value: p.id, label: p.name })), "All projects")}
        {["overview", "sprints", "tasks"].includes(tab) && select("sprint", "Sprint", sprint?.id, grouped.map((s) => ({ value: s.id, label: s.name })), "All sprints")}
        {managers && ["tasks", "bugs", "team"].includes(tab) && select("member", "Team member", member?.user_id, ctx.members.filter((m) => m.role !== "client").map((m) => ({ value: m.user_id, label: m.name })), "Everyone")}
        {TASK_TABS.includes(tab) ? statuses("tstatus", "Task status", flow.taskStatuses, taskStatus) : carried("tstatus", taskStatus)}
        {BUG_TABS.includes(tab) ? statuses("bstatus", "Bug status", flow.bugStatuses, bugStatus) : carried("bstatus", bugStatus)}
        <label className="flex flex-col gap-1 text-xs text-muted">From<input type="date" name="from" defaultValue={from} max={today} className="control" /></label>
        <label className="flex flex-col gap-1 text-xs text-muted">To<input type="date" name="to" defaultValue={to} className="control" /></label>
        <Button type="submit" variant="primary">Apply</Button>
        <Link href={`${base}?tab=${tab}`} className={buttonClass("ghost")}>Reset filters</Link>
        <span className="ml-auto flex items-center gap-3 text-xs whitespace-nowrap text-muted">{[7, 30, 90].map((d) => <Link key={d} className={textLink} href={preset(d)}>{d} days</Link>)}<span>{fmtDate(from)} – {fmtDate(to)}</span></span>
      </form>
      </FoldOnPhone>
      {(taskStatus.length > 0 || bugStatus.length > 0) && (
        <div className="mb-3"><Notice>Showing only {[taskStatus.length && `tasks in ${taskStatus.map((v) => flow.taskStatuses.find((s) => s.value === v)!.label).join(", ")}`, bugStatus.length && `bugs in ${bugStatus.map((v) => flow.bugStatuses.find((s) => s.value === v)!.label).join(", ")}`].filter(Boolean).join(" and ")}. Sprint velocity uses saved snapshots, which status filters do not change.</Notice></div>
      )}
      {body}
    </>
  );
}
