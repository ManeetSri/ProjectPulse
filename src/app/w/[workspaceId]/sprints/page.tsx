import Link from "next/link";
import { redirect } from "next/navigation";
import { SprintList, SprintPlanner } from "@/components/features/sprints";
import { Card, Empty, PageHeader, Tabs } from "@/components/ui";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Sprint, Task } from "@/lib/types";

export const metadata = { title: "Sprint Planning" };

export default async function Sprints({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ project?: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (isClient(ctx)) redirect(`/w/${workspaceId}/projects`);
  const { project: wanted } = await searchParams;
  const open = ctx.projects.filter((p) => p.status !== "archived");
  const project = open.find((p) => p.id === wanted) ?? open[0];
  if (!project) {
    return <><PageHeader title="Sprint Planning" /><Card><Empty title="No projects yet" hint="Sprints belong to a project." action={<Link className="text-sm font-medium text-accent-text" href={`/w/${workspaceId}/projects`}>Go to Projects</Link>} /></Card></>;
  }
  const db = await createClient();
  const [sprintsRes, tasks] = await Promise.all([
    db.from("sprints").select("*").eq("project_id", project.id).order("start_date", { ascending: false }),
    fetchAll<Task>(() => db.from("tasks").select("*").eq("project_id", project.id).order("position")),
  ]);
  const sprints = unwrap<Sprint[]>(sprintsRes);
  return (
    <>
      <PageHeader title="Sprint Planning" description="Plan sprints, move backlog work in, and keep history." />
      <Tabs active={project.id} items={open.map((p) => ({ key: p.id, label: p.name, href: `/w/${workspaceId}/sprints?project=${p.id}` }))} />
      <div className="space-y-4">
        <SprintList project={project} sprints={sprints} tasks={tasks} />
        <SprintPlanner key={project.id} project={project} sprints={sprints} tasks={tasks} />
      </div>
    </>
  );
}
