import { Explain } from "@/components/explain";
import { AccessDenied } from "@/components/access-denied";
import { PlanningBoard } from "@/components/features/planning";
import { NewSprintButton, SprintDirectory } from "@/components/features/sprints";
import { Card, Empty, PageHeader, Tabs, textLink } from "@/components/ui";
import { fetchAll, unwrap, withWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { groupSprints } from "@/lib/sprint-groups";
import { createClient } from "@/lib/supabase/server";
import type { Sprint, Task } from "@/lib/types";
import Link from "next/link";

export const metadata = { title: "Sprints" };

export default async function Sprints({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ project?: string; view?: string }> }) {
  const { workspaceId } = await params;
  const db = await createClient();
  const { project: wanted, view = "all" } = await searchParams;
  const planning = view === "plan";
  const [ctx, [sprintsRes, tasks]] = await withWorkspace(workspaceId, () => Promise.all([
    db.from("sprints").select("*").eq("workspace_id", workspaceId).order("start_date", { ascending: false }),
    // Planning draws the tasks; the list of sprints only counts them.
    fetchAll<Task>(() => db.from("tasks").select(planning ? "*" : "id, sprint_id, status").eq("workspace_id", workspaceId).order("position")),
  ]));
  if (!canVisit(ctx, "sprints")) return <AccessDenied workspaceId={workspaceId} what="sprints" />;
  const open = ctx.projects.filter((p) => p.status !== "archived");
  const header = <PageHeader title={<>Sprints<Explain term="sprint" /></>} description="Plan a stretch of work, add tasks to it and finish it." actions={<NewSprintButton />} />;
  if (!open.length) return <>{header}<Card><Empty title="No projects yet" hint="Sprints belong to a project." action={<Link className={textLink} href={`/w/${workspaceId}/projects`}>Go to Projects</Link>} /></Card></>;
  const project = open.find((p) => p.id === wanted) ?? open[0];
  const sprints = unwrap<Sprint[]>(sprintsRes);
  const own = sprints.filter((s) => s.project_id === project.id);
  return (
    <>
      {header}
      <Tabs active={planning ? "plan" : "all"} items={[{ key: "all", label: "All sprints", href: `/w/${workspaceId}/sprints`, count: groupSprints(sprints).length },{ key: "plan", label: "Planning", href: `/w/${workspaceId}/sprints?view=plan${wanted ? `&project=${wanted}` : ""}` }]} />
      {planning ? (
        <>
          <Tabs label="Project" active={project.id} items={open.map((p) => ({ key: p.id, label: p.name, href: `/w/${workspaceId}/sprints?view=plan&project=${p.id}` }))} />
          {own.some((s) => s.status !== "completed")
            ? <PlanningBoard key={project.id} project={project} sprints={own} tasks={tasks.filter((t) => t.project_id === project.id)} />
            : <Card><Empty title={`No open sprint in ${project.name}`} hint="Create a sprint, then add tasks to it." action={<NewSprintButton projectId={project.id} />} /></Card>}
        </>
      ) : <SprintDirectory key={wanted ?? ""} sprints={sprints} tasks={tasks} initialProject={open.some((p) => p.id === wanted) ? wanted : undefined} />}
    </>
  );
}
