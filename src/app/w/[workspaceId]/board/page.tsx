import { AccessDenied } from "@/components/access-denied";
import { redirect } from "next/navigation";
import { FilteredBoard } from "@/components/features/tasks";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { Card, Empty, PageHeader, Tabs } from "@/components/ui";
import { withWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { loadTasks } from "@/lib/task-list";

export const metadata = { title: "Board" };

export default async function BoardPage({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string; overdue?: string }> }) {
  const { workspaceId } = await params;
  const { view = "all", overdue } = await searchParams;
  const [ctx, { tasks, sprints }] = await withWorkspace(workspaceId, () => loadTasks(workspaceId));
  if (!canVisit(ctx, "board")) return <AccessDenied workspaceId={workspaceId} what="the board" />;
  // Older links to list layouts now live on the Tasks page.
  if (view === "table") redirect(`/w/${workspaceId}/tasks${overdue ? "?scope=overdue" : ""}`);
  if (view === "backlog") redirect(`/w/${workspaceId}/backlog`);
  const active = sprints.filter((s) => s.status === "active");
  const shown = view === "mine" ? tasks.filter((t) => t.assignee_id === ctx.userId) : view === "sprint" ? tasks.filter((t) => active.some((s) => s.id === t.sprint_id)) : tasks;
  return (
    <>
      <PageHeader title="Board" description="Tasks across every project you can access, by status." actions={<NewTaskButton />} />
      <Tabs active={view} items={[["all", "All tasks"], ["sprint", "Active sprints"], ["mine", "My tasks"]].map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/board?view=${key}` }))} />
      {tasks.length === 0 ? <Card><Empty title="No tasks yet" hint="Create the first task for one of your projects." action={<NewTaskButton />} /></Card>
        : view === "sprint" && !active.length ? <Card><Empty title="No active sprint" hint="Start a sprint on the Sprints page and add tasks to it." /></Card>
        : <FilteredBoard key={view} tasks={shown} sprints={sprints} mine={view === "mine" ? ctx.userId : undefined} within={view === "sprint" ? active.map((s) => s.id) : undefined} />}
    </>
  );
}
