import { TaskView } from "@/components/features/task-view";
import { Crumbs } from "@/components/shell/crumbs";
import { getWorkspace } from "@/lib/data";
import { loadTask } from "@/lib/task-data";

export const metadata = { title: "Task" };

export default async function TaskPage({ params }: { params: Promise<{ workspaceId: string; taskId: string }> }) {
  const { workspaceId, taskId } = await params;
  const data = await loadTask(workspaceId, taskId);
  const project = (await getWorkspace(workspaceId)).projects.find((p) => p.id === data.task.project_id);
  return (
    <>
      <Crumbs items={[{ label: "Projects", href: "/projects" }, { label: project?.name ?? "Project", href: `/projects/${data.task.project_id}` }, { label: data.task.key }]} />
      <TaskView {...data} />
    </>
  );
}
