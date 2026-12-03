import { redirect } from "next/navigation";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { ImportTasksButton } from "@/components/features/import";
import { TaskExplorer } from "@/components/features/tasks";
import { PageHeader } from "@/components/ui";
import { TASK_SCOPES } from "@/lib/constants";
import { getWorkspace } from "@/lib/data";
import { isClient } from "@/lib/permissions";
import { loadTasks } from "@/lib/task-list";

export const metadata = { title: "Tasks" };

export default async function Tasks({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ scope?: string }> }) {
  const { workspaceId } = await params;
  const { scope: wanted = "all" } = await searchParams;
  if (isClient(await getWorkspace(workspaceId))) redirect(`/w/${workspaceId}/projects`);
  const scope = TASK_SCOPES.some(([k]) => k === wanted) ? wanted : "all";
  const { tasks, sprints } = await loadTasks(workspaceId);
  return (
    <>
      <PageHeader title="Tasks" description={`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} across the projects you can access.`} actions={<><ImportTasksButton /><NewTaskButton /></>} />
      <TaskExplorer key={scope} tasks={tasks} sprints={sprints} scope={scope} path="tasks" />
    </>
  );
}
