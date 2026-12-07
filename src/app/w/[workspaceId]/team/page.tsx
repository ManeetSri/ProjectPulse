import { AccessDenied } from "@/components/access-denied";
import { AssignClientsButton } from "@/components/features/assignments";
import { InviteButton, Members, TransferButton, type Workload } from "@/components/features/members";
import { PageHeader } from "@/components/ui";
import { BUG_DONE } from "@/lib/constants";
import { fetchAll, getWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { loadMembership } from "@/lib/members";
import { can, canp, canVisit, isWritable } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Members" };

export default async function Team({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ member?: string }> }) {
  const { workspaceId } = await params;
  const { member } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "team")) return <AccessDenied workspaceId={workspaceId} what="member management" />;
  const everyone = can(ctx, "workspace.manage_members");
  // A project manager sees the people on the projects they staff.
  const only = everyone ? undefined : [...new Set([ctx.userId, ...ctx.projects.filter((p) => canp(ctx, p.id, "project.manage_members")).flatMap((p) => p.member_ids)])];
  const db = await createClient();
  const { removed } = await loadMembership(ctx);
  let workload: Workload | undefined;
  if (can(ctx, "reports.team")) {
    const [t, allBugs] = await Promise.all([
      fetchAll<{ assignee_id: string }>(() => db.from("tasks").select("id, assignee_id").eq("workspace_id", workspaceId).neq("status", "done").not("assignee_id", "is", null)),
      fetchAll<{ assignee_id: string; status: string }>(() => db.from("bugs").select("id, assignee_id, status").eq("workspace_id", workspaceId).not("assignee_id", "is", null)),
    ]);
    const b = allBugs.filter((x) => !BUG_DONE.includes(x.status));
    workload = Object.fromEntries(ctx.members.map((m) => [m.user_id, { tasks: t.filter((x) => x.assignee_id === m.user_id).length, bugs: b.filter((x) => x.assignee_id === m.user_id).length }]));
  }
  return (
    <>
      <PageHeader title="Members" description={everyone ? `Everyone in ${ctx.workspace.name}.` : "People on the projects you manage."}
        actions={isWritable(ctx) && <>
          {can(ctx, "workspace.manage_ownership") && <TransferButton />}
          <AssignClientsButton />
          {can(ctx, "workspace.manage_members") && <InviteButton />}
        </>} />
      <Members key={member ?? ""} removed={removed} workload={workload} only={only} initialMember={isUuid(member) ? member : undefined} />
    </>
  );
}
