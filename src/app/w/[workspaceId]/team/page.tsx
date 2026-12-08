import { AccessDenied } from "@/components/access-denied";
import { ClientAccessButton } from "@/components/features/assignments";
import { InviteButton, Members, TransferButton, type Workload } from "@/components/features/members";
import { PageHeader } from "@/components/ui";
import { BUG_DONE } from "@/lib/constants";
import { fetchAll, withWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { loadRemoved } from "@/lib/members";
import { can, canp, canVisit, isWritable } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Members" };

export default async function Team({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ member?: string }> }) {
  const { workspaceId } = await params;
  const { member } = await searchParams;
  const db = await createClient();
  const [ctx, [gone, openTasks, assignedBugs]] = await withWorkspace(workspaceId, () => Promise.all([
    loadRemoved(workspaceId),
    fetchAll<{ assignee_id: string }>(() => db.from("tasks").select("id, assignee_id").eq("workspace_id", workspaceId).neq("status", "done").not("assignee_id", "is", null)),
    fetchAll<{ assignee_id: string; status: string }>(() => db.from("bugs").select("id, assignee_id, status").eq("workspace_id", workspaceId).not("assignee_id", "is", null)),
  ]));
  if (!canVisit(ctx, "team")) return <AccessDenied workspaceId={workspaceId} what="member management" />;
  const everyone = can(ctx, "workspace.manage_members");
  // A project manager sees the people on the projects they staff.
  const only = everyone ? undefined : [...new Set([ctx.userId, ...ctx.projects.filter((p) => canp(ctx, p.id, "project.manage_members")).flatMap((p) => p.member_ids)])];
  const removed = everyone ? gone : [];
  let workload: Workload | undefined;
  if (can(ctx, "reports.team")) {
    const open = assignedBugs.filter((x) => !BUG_DONE.includes(x.status));
    workload = Object.fromEntries(ctx.members.map((m) => [m.user_id, { tasks: openTasks.filter((x) => x.assignee_id === m.user_id).length, bugs: open.filter((x) => x.assignee_id === m.user_id).length }]));
  }
  return (
    <>
      <PageHeader title="Members" description={everyone ? `Everyone in ${ctx.workspace.name}.` : "People on the projects you manage."}
        actions={isWritable(ctx) && <>
          {can(ctx, "workspace.manage_ownership") && <TransferButton />}
          <ClientAccessButton />
          {can(ctx, "workspace.manage_members") && <InviteButton />}
        </>} />
      <Members key={member ?? ""} removed={removed} workload={workload} only={only} initialMember={isUuid(member) ? member : undefined} />
    </>
  );
}
