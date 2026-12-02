import { Chart } from "@/components/charts";
import { NewBugButton } from "@/components/dialogs/bug-dialog";
import { BugTracker } from "@/components/features/bugs";
import { PageHeader, Stat, Tabs } from "@/components/ui";
import { BUG_DONE, ENVIRONMENTS, workflow } from "@/lib/constants";
import { fetchAll, getWorkspace } from "@/lib/data";
import { countBy, resolution } from "@/lib/metrics";
import { isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Bug } from "@/lib/types";

export const metadata = { title: "Bug Tracker" };

export default async function Bugs({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string; project?: string }> }) {
  const { workspaceId } = await params;
  const { view = "list", project } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const db = await createClient();
  const bugs = await fetchAll<Bug>(() => db.from("bugs").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }));
  const open = bugs.filter((b) => !BUG_DONE.includes(b.status));
  const flow = workflow(ctx.workspace.settings.workflow);
  const rate = resolution(bugs);
  const tabs = [["list", "List"], ["kanban", "Kanban"], ["stats", "Statistics"]];
  return (
    <>
      <PageHeader title="Bug Tracker" description={isClient(ctx) ? "Issues you reported or that were shared with you." : "Report, triage, fix and verify."} actions={<NewBugButton />} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open" value={open.length} />
        <Stat label="Open critical" value={open.filter((b) => b.severity === "critical").length} tone={open.some((b) => b.severity === "critical") ? "danger" : undefined} />
        <Stat label="Awaiting verification" value={bugs.filter((b) => b.status === "ready_for_qa").length} />
        <Stat label="Resolution rate" value={rate.rate === null ? "—" : `${rate.rate}%`} hint={rate.valid ? `${rate.resolved} of ${rate.valid} valid reports` : "No reports yet"} />
      </div>
      <Tabs active={view} items={tabs.map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/bugs?view=${key}${project ? `&project=${project}` : ""}` }))} />
      {view === "stats" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Chart title="Open bugs by severity" kind="bars" xKey="name" xLabel="Severity" series={[{ key: "count", label: "Open bugs" }]} data={countBy(open, flow.severities, (b) => b.severity)} />
          <Chart title="All bugs by status" kind="bars" xKey="name" xLabel="Status" series={[{ key: "count", label: "Bugs" }]} data={countBy(bugs, flow.bugStatuses, (b) => b.status)} />
          <Chart title="Open bugs by environment" kind="bars" xKey="name" xLabel="Environment" series={[{ key: "count", label: "Open bugs" }]} data={countBy(open, ENVIRONMENTS, (b) => b.environment)} />
          <Chart title="Open bugs by project" kind="bars" xKey="name" xLabel="Project" series={[{ key: "count", label: "Open bugs" }]} data={countBy(open, ctx.projects.map((p) => ({ value: p.id, label: p.name })), (b) => b.project_id)} />
        </div>
      ) : <BugTracker key={view} bugs={bugs} view={view === "kanban" ? "kanban" : "list"} initialProject={project} />}
    </>
  );
}
