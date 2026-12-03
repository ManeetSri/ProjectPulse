import { InviteButton, Members, TransferButton, type Workload } from "@/components/features/members";
import { PageHeader } from "@/components/ui";
import { BUG_DONE } from "@/lib/constants";
import { fetchAll, getWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { loadMembership } from "@/lib/members";
import { can, isClient, isWritable } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Members" };

export default async function Team({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ member?: string }> }) {
  const { workspaceId } = await params;
  const { member } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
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
      <PageHeader title="Members" description={isClient(ctx) ? "People working on projects shared with you." : `Everyone in ${ctx.workspace.name}.`}
        actions={isWritable(ctx) && <>{can(ctx, "workspace.manage_ownership") && <TransferButton />}{can(ctx, "workspace.manage_members") && <InviteButton />}</>} />
      <Members key={member ?? ""} removed={removed} workload={workload} initialMember={isUuid(member) ? member : undefined} />
    </>
  );
}
