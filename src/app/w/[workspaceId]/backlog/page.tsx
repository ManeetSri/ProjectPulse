import { AccessDenied } from "@/components/access-denied";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { TaskExplorer } from "@/components/features/tasks";
import { PageHeader } from "@/components/ui";
import { withWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { loadTasks } from "@/lib/task-list";

export const metadata = { title: "Backlog" };

export default async function Backlog({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const [ctx, { tasks, sprints }] = await withWorkspace(workspaceId, () => loadTasks(workspaceId));
  if (!canVisit(ctx, "backlog")) return <AccessDenied workspaceId={workspaceId} what="the backlog" />;
  return (
    <>
      <PageHeader title="Backlog" description="Unfinished work that is not in a sprint yet. Plan it from a task, or on the Sprints page." actions={<NewTaskButton label="Add backlog item" />} />
      <TaskExplorer tasks={tasks} sprints={sprints} scope="backlog" path="backlog" />
    </>
  );
}
