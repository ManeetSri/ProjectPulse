import { AlertTriangle, Bug as BugIcon, CheckCircle2, CircleDot } from "lucide-react";
import { Chart } from "@/components/charts";
import { NewBugButton } from "@/components/dialogs/bug-dialog";
import { BugTracker, type RelatedTask } from "@/components/features/bugs";
import { NoProject } from "@/components/no-project";
import { Metrics, PageHeader, Tabs } from "@/components/ui";
import { BUG_DONE, BUG_SCOPES, ENVIRONMENTS, workflow } from "@/lib/constants";
import { fetchAll, withWorkspace } from "@/lib/data";
import { countBy, resolution } from "@/lib/metrics";
import { isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Bug } from "@/lib/types";

export const metadata = { title: "Bugs" };

export default async function Bugs({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string; scope?: string; project?: string }> }) {
  const { workspaceId } = await params;
  const { view: wanted = "board", scope: requested, project } = await searchParams;
  // "kanban" is accepted so older links keep working.
  const view = wanted === "list" || wanted === "table" ? "list" : wanted === "stats" ? "stats" : "board";
  // A board shows every stage unless asked to narrow; a table starts with what is open.
  const scope = BUG_SCOPES.find(([k]) => k === requested)?.[0] ?? (view === "board" ? "all" : "open");
  const db = await createClient();
  // Each bug brings its related task with it; row level security leaves that out for a client.
  const [ctx, rows] = await withWorkspace(workspaceId, () => fetchAll<Bug & { tasks?: RelatedTask | null }>(() => db.from("bugs").select("*, tasks(id, key, title)").eq("workspace_id", workspaceId).order("created_at", { ascending: false })));
  const bugs: Bug[] = rows.map((row) => { const bug = { ...row }; delete bug.tasks; return bug; });
  const related = [...new Map(rows.flatMap((row) => (row.tasks ? [[row.tasks.id, row.tasks] as const] : []))).values()];
  const open = bugs.filter((b) => !BUG_DONE.includes(b.status));
  const flow = workflow(ctx.workspace.settings.workflow);
  const rate = resolution(bugs);
  const base = `/w/${workspaceId}/bugs`;
  const keep = project ? `&project=${project}` : "";
  return (
    <>
      <PageHeader title={isClient(ctx) ? "Problems" : "Bugs"} description={isClient(ctx) ? "Problems you reported or that were shared with you." : "What is broken, who is fixing it and what still needs checking."} actions={<NewBugButton />} />
      <Metrics className="mb-4" items={[
        { label: "Open", value: open.length, icon: BugIcon, href: `${base}?scope=open` },
        { label: "Open critical", value: open.filter((b) => b.severity === "critical").length, tone: open.some((b) => b.severity === "critical") ? "danger" : undefined, icon: AlertTriangle },
        { label: "Awaiting verification", value: bugs.filter((b) => b.status === "ready_for_qa").length, icon: CircleDot },
        { label: "Resolution rate", value: rate.rate === null ? "—" : `${rate.rate}%`, hint: rate.valid ? `${rate.resolved} of ${rate.valid} valid reports` : "No reports yet", icon: CheckCircle2 },
      ]} />
      <Tabs label="Bug views" active={view === "stats" ? "stats" : "board"} items={[["board", "Board"], ["stats", "Statistics"]].map(([key, label]) => ({ key, label, href: `${base}?view=${key}${keep}` }))} />
      {ctx.projects.length === 0 ? <NoProject /> : view === "stats" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Chart title="Open bugs by how bad they are" kind="bars" xKey="name" xLabel="How bad" series={[{ key: "count", label: "Open bugs" }]} data={countBy(open, flow.severities, (b) => b.severity)} />
          <Chart title="All bugs by status" kind="bars" xKey="name" xLabel="Status" series={[{ key: "count", label: "Bugs" }]} data={countBy(bugs, flow.bugStatuses, (b) => b.status)} />
          <Chart title="Open bugs by environment" kind="bars" xKey="name" xLabel="Environment" series={[{ key: "count", label: "Open bugs" }]} data={countBy(open, ENVIRONMENTS, (b) => b.environment)} />
          <Chart title="Open bugs by project" kind="bars" xKey="name" xLabel="Project" series={[{ key: "count", label: "Open bugs" }]} data={countBy(open, ctx.projects.map((p) => ({ value: p.id, label: p.name })), (b) => b.project_id)} />
        </div>
      ) : <BugTracker key={`${view}-${scope}`} bugs={bugs} view={view} scope={scope} initialProject={project} related={related} />}
    </>
  );
}
