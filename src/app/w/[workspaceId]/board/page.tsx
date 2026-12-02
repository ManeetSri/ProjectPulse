import { redirect } from "next/navigation";
import { FilteredTasks } from "@/components/features/tasks";
import { NewTaskButton } from "@/components/dialogs/task-dialog";
import { Card, Empty, PageHeader, Tabs } from "@/components/ui";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Task } from "@/lib/types";

export const metadata = { title: "Task Board" };

const VIEWS = [["kanban", "Kanban"], ["table", "Table"], ["mine", "My Tasks"], ["sprint", "Sprint Board"], ["backlog", "Backlog"]] as const;

export default async function BoardPage({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string; overdue?: string }> }) {
  const { workspaceId } = await params;
  const { view = "kanban", overdue } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (isClient(ctx)) redirect(`/w/${workspaceId}/projects`);
  const db = await createClient();
  const sprintIds = view === "sprint"
    ? unwrap<{ id: string }[]>(await db.from("sprints").select("id").eq("workspace_id", workspaceId).eq("status", "active")).map((s) => s.id)
    : [];
  const tasks = await fetchAll<Task>(() => {
    let query = db.from("tasks").select("*").eq("workspace_id", workspaceId).order("position");
    if (view === "mine") query = query.eq("assignee_id", ctx.userId);
    if (view === "backlog") query = query.is("sprint_id", null).neq("status", "done");
    if (view === "sprint") query = query.in("sprint_id", sprintIds);
    return query;
  });
  return (
    <>
      <PageHeader title="Task Board" description="Tasks across every project you can access." actions={<NewTaskButton />} />
      <Tabs active={view} items={VIEWS.map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/board?view=${key}` }))} />
      {tasks.length === 0 && (view === "kanban" || view === "sprint") ? (
        <Card><Empty title={view === "sprint" ? "No tasks in an active sprint" : "No tasks yet"} hint={view === "sprint" ? "Start a sprint in Sprint Planning and add tasks to it." : "Create the first task for one of your projects."} action={<NewTaskButton />} /></Card>
      ) : (
        <FilteredTasks key={view} tasks={tasks} view={view === "kanban" || view === "sprint" ? "board" : "table"} initial={overdue ? { overdue: true } : undefined} />
      )}
    </>
  );
}
