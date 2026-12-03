import { redirect } from "next/navigation";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { TaskExplorer } from "@/components/features/tasks";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { isClient } from "@/lib/permissions";
import { loadTasks } from "@/lib/task-list";

export const metadata = { title: "Backlog" };

export default async function Backlog({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  if (isClient(await getWorkspace(workspaceId))) redirect(`/w/${workspaceId}/projects`);
  const { tasks, sprints } = await loadTasks(workspaceId);
  return (
    <>
      <PageHeader title="Backlog" description="Unfinished work that is not in a sprint yet. Plan it from a task, or on the Sprints page." actions={<NewTaskButton label="Add backlog item" />} />
      <TaskExplorer tasks={tasks} sprints={sprints} scope="backlog" path="backlog" />
    </>
  );
}
