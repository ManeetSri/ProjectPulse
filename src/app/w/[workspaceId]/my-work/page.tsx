import { AccessDenied } from "@/components/access-denied";
import { ActionItems } from "@/components/features/meetings";
import { TaskTable } from "@/components/features/tasks";
import { BugLines, MeetingLines } from "@/components/lists";
import { Card, Empty, PageHeader } from "@/components/ui";
import { BUG_DONE } from "@/lib/constants";
import { getWorkspace, unwrap } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem, Bug, Meeting, Task } from "@/lib/types";

export const metadata = { title: "My work" };

export default async function MyWork({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "my-work")) return <AccessDenied workspaceId={workspaceId} what="My work" />;
  const db = await createClient();
  const base = `/w/${workspaceId}`;
  const [tasksRes, bugsRes, meetingsRes, actionsRes] = await Promise.all([
    db.from("tasks").select("*").eq("workspace_id", workspaceId).eq("assignee_id", ctx.userId).neq("status", "done"),
    db.from("bugs").select("*").eq("workspace_id", workspaceId).or(`assignee_id.eq.${ctx.userId},reporter_id.eq.${ctx.userId}`).order("updated_at", { ascending: false }),
    db.from("meetings").select("*, meeting_participants!inner(user_id)").eq("workspace_id", workspaceId).eq("meeting_participants.user_id", ctx.userId).eq("status", "scheduled").gte("ends_at", new Date().toISOString()).order("starts_at"),
    db.from("action_items").select("*").eq("workspace_id", workspaceId).eq("assignee_id", ctx.userId).order("status", { ascending: false }).order("due_date"),
  ]);
  const bugs = unwrap<Bug[]>(bugsRes);
  const assigned = bugs.filter((b) => b.assignee_id === ctx.userId && !BUG_DONE.includes(b.status));
  const reported = bugs.filter((b) => b.reporter_id === ctx.userId && !BUG_DONE.includes(b.status));
  const actions = unwrap<ActionItem[]>(actionsRes);
  const titles = unwrap<{ id: string; title: string }[]>(await db.from("meetings").select("id, title").in("id", actions.map((a) => a.meeting_id)));
  const projects = Object.fromEntries(ctx.projects.map((p) => [p.id, p.name]));

  return (
    <>
      <PageHeader title="My work" description={`Everything on your plate in ${ctx.workspace.name}.`} />
      <div className="space-y-4">
        <section><h2 className="mb-2 text-sm font-semibold">My open tasks</h2><TaskTable tasks={unwrap<Task[]>(tasksRes)} empty={<Empty title="No open tasks assigned to you" />} /></section>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title={`Bugs assigned to me (${assigned.length})`} flush><BugLines bugs={assigned} base={base} projects={projects} empty="No open bugs assigned to you" /></Card>
          <Card title={`My open reports (${reported.length})`} flush><BugLines bugs={reported} base={base} projects={projects} empty="You have no open reports" /></Card>
          <Card title="My upcoming meetings" flush><MeetingLines meetings={unwrap<Meeting[]>(meetingsRes)} base={base} zone={ctx.profile.timezone} projects={projects} /></Card>
          <ActionItems items={actions} showMeeting titles={Object.fromEntries(titles.map((t) => [t.id, t.title]))} />
        </div>
      </div>
    </>
  );
}
