import { AccessDenied } from "@/components/access-denied";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { ImportTasksButton } from "@/components/features/import";
import { TaskExplorer } from "@/components/features/tasks";
import { NoProject } from "@/components/no-project";
import { PageHeader } from "@/components/ui";
import { TASK_SCOPES } from "@/lib/constants";
import { withWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { loadTasks } from "@/lib/task-list";

export const metadata = { title: "Tasks" };

export default async function Tasks({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ scope?: string; layout?: string; project?: string }> }) {
  const { workspaceId } = await params;
  const { scope: wanted = "all", layout, project } = await searchParams;
  const [ctx, { tasks, sprints }] = await withWorkspace(workspaceId, () => loadTasks(workspaceId));
  if (!canVisit(ctx, "tasks")) return <AccessDenied workspaceId={workspaceId} what="the task list" />;
  const scope = TASK_SCOPES.some(([k]) => k === wanted) ? wanted : "all";
  return (
    <>
      <PageHeader title="Tasks" description={`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} across the projects you can access.`} actions={<><ImportTasksButton /><NewTaskButton /></>} />
      {ctx.projects.length === 0 ? <NoProject /> : <TaskExplorer key={scope} tasks={tasks} sprints={sprints} scope={scope} asked={layout === "board" ? "status" : layout === "table" ? "table" : undefined} project={ctx.projects.some((p) => p.id === project) ? project : undefined} />}
    </>
  );
}
