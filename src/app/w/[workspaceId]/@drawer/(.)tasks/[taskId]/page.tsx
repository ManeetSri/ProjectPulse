import { TaskView } from "@/components/features/task-view";
import { RecordDrawer } from "@/components/record-drawer";
import { loadTask } from "@/lib/task-data";

export const metadata = { title: "Task" };

export default async function TaskDrawer({ params }: { params: Promise<{ workspaceId: string; taskId: string }> }) {
  const { workspaceId, taskId } = await params;
  const data = await loadTask(workspaceId, taskId);
  return <RecordDrawer title={data.task.key}><TaskView {...data} inDrawer /></RecordDrawer>;
}
