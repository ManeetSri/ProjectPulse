import { NewProjectButton } from "@/components/dialogs/project-dialog";
import { ProjectDirectory } from "@/components/features/projects";
import { PageHeader, Tabs } from "@/components/ui";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { todayIn } from "@/lib/format";
import { isClient } from "@/lib/permissions";
import { projectRows } from "@/lib/project-rows";
import { createClient } from "@/lib/supabase/server";
import type { Bug, ProgressRow, Task } from "@/lib/types";

export const metadata = { title: "Projects" };

const CLOSED = ["completed", "archived"];

export default async function Projects({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string }> }) {
  const { workspaceId } = await params;
  const { view = "current" } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const client = isClient(ctx);
  const db = await createClient();
  const [progressRes, bugs, tasks] = await Promise.all([
    db.rpc("project_progress", { p_workspace: workspaceId }),
    fetchAll<Bug>(() => db.from("bugs").select("id, project_id, status").eq("workspace_id", workspaceId)),
    client ? null : fetchAll<Task>(() => db.from("tasks").select("id, project_id, status, due_date").eq("workspace_id", workspaceId).neq("status", "done")),
  ]);
  const inView = (status: string, v: string) => (v === "all" ? true : v === "closed" ? CLOSED.includes(status) : !CLOSED.includes(status));
  const projects = ctx.projects.filter((p) => inView(p.status, view));
  const rows = projectRows(projects, ctx.members, unwrap<ProgressRow[]>(progressRes), bugs, tasks, todayIn(ctx.profile.timezone));
  return (
    <>
      <PageHeader title="Projects" description={client ? "Projects shared with you." : "Projects you can access in this workspace."} actions={<NewProjectButton />} />
      <Tabs active={view} items={[["current", "Current"], ["closed", "Completed & archived"], ["all", "All"]].map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/projects?view=${key}`, count: ctx.projects.filter((p) => inView(p.status, key)).length }))} />
      <ProjectDirectory key={view} rows={rows} emptyView={projects.length === 0} />
    </>
  );
}
